//! Phase 9 — the container listing.
//!
//! The daemon answers with a flat array; a developer thinks in stacks. What is tested here is
//! the translation between the two, and the distinctions a shorter implementation loses: a port
//! that is published to the host versus one that is merely exposed, and a Compose project read
//! from the container's own labels rather than guessed from its name.

use cleanux_docker::containers::{group_into_stacks, parse_containers, ContainerState};

fn listing(entries: &str) -> Vec<cleanux_docker::Container> {
    let (containers, skipped) =
        parse_containers(entries.as_bytes()).expect("the fixture should parse");
    assert_eq!(skipped, 0, "this fixture has no unreadable entries");
    containers
}

const COMPOSE_STACK: &str = r#"[
  {
    "Id": "aaaa111122223333",
    "Names": ["/shop-web-1"],
    "Image": "nginx:alpine",
    "State": "running",
    "Status": "Up 2 hours",
    "Created": 1700000200,
    "Ports": [{"IP": "0.0.0.0", "PrivatePort": 80, "PublicPort": 8080, "Type": "tcp"}],
    "Labels": {"com.docker.compose.project": "shop", "com.docker.compose.service": "web"}
  },
  {
    "Id": "bbbb111122223333",
    "Names": ["/shop-db-1"],
    "Image": "postgres:16",
    "State": "running",
    "Status": "Up 2 hours",
    "Created": 1700000100,
    "Ports": [{"PrivatePort": 5432, "Type": "tcp"}],
    "Labels": {"com.docker.compose.project": "shop", "com.docker.compose.service": "db"}
  },
  {
    "Id": "cccc111122223333",
    "Names": ["/scratch"],
    "Image": "ubuntu:24.04",
    "State": "exited",
    "Status": "Exited (137) 3 days ago",
    "Created": 1700000000,
    "Ports": [],
    "Labels": {}
  }
]"#;

#[test]
fn a_container_is_read_with_its_name_unprefixed() {
    let containers = listing(COMPOSE_STACK);

    let web = &containers[0];
    assert_eq!(
        web.name, "shop-web-1",
        "the API's leading slash is not part of the name"
    );
    assert_eq!(web.image, "nginx:alpine");
    assert_eq!(web.state, ContainerState::Running);
    assert_eq!(web.short_id(), "aaaa11112222");
}

#[test]
fn the_daemons_own_status_line_is_passed_through() {
    // "Exited (137)" is often the only clue that something was OOM-killed. Re-deriving it from
    // the state would throw the exit code away.
    let containers = listing(COMPOSE_STACK);
    let scratch = containers
        .iter()
        .find(|container| container.name == "scratch")
        .expect("the standalone container");

    assert_eq!(scratch.state, ContainerState::Exited);
    assert_eq!(scratch.status, "Exited (137) 3 days ago");
}

#[test]
fn a_published_port_is_told_apart_from_an_exposed_one() {
    // This is the distinction the tab exists to show: 8080 is reachable from a browser, 5432
    // is only reachable from inside the compose network.
    let containers = listing(COMPOSE_STACK);

    let web = &containers[0];
    assert_eq!(web.ports[0].host_label().as_deref(), Some("0.0.0.0:8080"));
    assert_eq!(web.ports[0].container_port, 80);

    let db = containers
        .iter()
        .find(|container| container.name == "shop-db-1")
        .expect("the database");
    assert_eq!(db.ports[0].host_label(), None);
    assert_eq!(db.ports[0].container_port, 5432);
}

#[test]
fn an_ipv6_binding_is_bracketed() {
    let containers = listing(
        r#"[{"Id":"dddd1111","Names":["/v6"],"State":"running","Created":1,
             "Ports":[{"IP":"::","PrivatePort":80,"PublicPort":8080,"Type":"tcp"}]}]"#,
    );

    assert_eq!(
        containers[0].ports[0].host_label().as_deref(),
        Some("[::]:8080"),
        "an unbracketed IPv6 address makes the port ambiguous"
    );
}

#[test]
fn the_same_port_on_two_address_families_is_listed_once() {
    // The daemon reports a published port once per family; showing "8080, 8080" is noise.
    let containers = listing(
        r#"[{"Id":"eeee1111","Names":["/dual"],"State":"running","Created":1,"Ports":[
             {"IP":"0.0.0.0","PrivatePort":80,"PublicPort":8080,"Type":"tcp"},
             {"IP":"::","PrivatePort":80,"PublicPort":8080,"Type":"tcp"}]}]"#,
    );

    assert_eq!(containers[0].ports.len(), 1);
}

#[test]
fn a_udp_port_keeps_its_protocol() {
    let containers = listing(
        r#"[{"Id":"ffff1111","Names":["/dns"],"State":"running","Created":1,
             "Ports":[{"IP":"0.0.0.0","PrivatePort":53,"PublicPort":5353,"Type":"udp"}]}]"#,
    );

    assert_eq!(containers[0].ports[0].protocol, "udp");
}

#[test]
fn containers_are_grouped_by_their_compose_project() {
    let stacks = group_into_stacks(listing(COMPOSE_STACK));

    assert_eq!(stacks.len(), 2);
    assert_eq!(stacks[0].project.as_deref(), Some("shop"));
    assert_eq!(stacks[0].containers.len(), 2);
    assert_eq!(stacks[0].running(), 2);
    // Standalone containers are their own group, at the end — not appended to somebody's stack.
    assert_eq!(stacks[1].project, None);
    assert_eq!(stacks[1].containers.len(), 1);
}

#[test]
fn a_stack_is_ordered_by_service_name() {
    let stacks = group_into_stacks(listing(COMPOSE_STACK));

    let services: Vec<_> = stacks[0]
        .containers
        .iter()
        .map(|container| container.service.as_deref().unwrap_or_default())
        .collect();
    assert_eq!(services, vec!["db", "web"]);
}

#[test]
fn a_container_renamed_by_hand_is_still_in_its_stack() {
    // `container_name:` in a compose file defeats every prefix-matching implementation. The
    // label does not care.
    let stacks = group_into_stacks(listing(
        r#"[{"Id":"1111aaaa","Names":["/my-own-name"],"State":"running","Created":1,
             "Labels":{"com.docker.compose.project":"shop","com.docker.compose.service":"cache"}}]"#,
    ));

    assert_eq!(stacks[0].project.as_deref(), Some("shop"));
    assert_eq!(stacks[0].containers[0].name, "my-own-name");
}

#[test]
fn a_state_this_build_has_not_heard_of_is_kept_by_name() {
    let containers =
        listing(r#"[{"Id":"2222aaaa","Names":["/odd"],"State":"hibernating","Created":1}]"#);

    assert_eq!(
        containers[0].state,
        ContainerState::Unknown("hibernating".into()),
        "an unknown state must not make a container vanish from the list"
    );
    assert!(!containers[0].state.is_measurable());
}

#[test]
fn an_unreadable_entry_is_counted_not_fatal() {
    // One malformed container must not empty the tab, and the count is what lets the UI say so.
    let (containers, skipped) = parse_containers(
        br#"[{"Names":["/no-id"]},{"Id":"3333aaaa","Names":["/fine"],"State":"running","Created":1}]"#,
    )
    .expect("the array itself is fine");

    assert_eq!(containers.len(), 1);
    assert_eq!(skipped, 1);
}

#[test]
fn a_container_with_no_name_falls_back_to_its_short_id() {
    let containers =
        listing(r#"[{"Id":"abcdef0123456789","Names":[],"State":"running","Created":1}]"#);

    assert_eq!(containers[0].name, "abcdef012345");
}

#[test]
fn an_empty_daemon_is_an_empty_list_not_an_error() {
    assert!(listing("[]").is_empty());
    assert!(group_into_stacks(Vec::new()).is_empty());
}

#[test]
fn something_that_is_not_an_array_is_an_error() {
    assert!(parse_containers(br#"{"message":"permission denied"}"#).is_err());
}

#[test]
fn only_running_containers_can_be_measured() {
    assert!(ContainerState::Running.is_measurable());
    assert!(!ContainerState::Exited.is_measurable());
    assert!(!ContainerState::Paused.is_measurable());
}
