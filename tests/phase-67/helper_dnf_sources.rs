//! Phase 67 — the sources dnf5 could not reach, from what it prints when it still succeeds.
//!
//! Captured on Fedora 43 (dnf5 5.2, which cuts the errors at 80 columns) and Fedora 44.

use super::repos_failed_from_output;

const FEDORA_43: &str = r#"Updating and loading repositories:
 A source with a much longer name than  ???% |   0.0   B/s |   0.0   B |  00m00s
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/two/repod
>>> Curl error (6): Could not resolve hostname for http://no-such-host.invalid/t
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/two/repod
>>> Curl error (6): Could not resolve hostname for http://no-such-host.invalid/t
>>> Usable URL not found
 QA down                                ???% |   0.0   B/s |   0.0   B |  00m00s
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/down/repo
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/down/repo
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/down/repo
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/down/repo
>>> Usable URL not found
 Fedora 43 openh264 (From Cisco) - x86_ 100% |   2.2 KiB/s |   5.8 KiB |  00m03s
 Fedora 43 - x86_64 - Updates           100% |   1.7 MiB/s |  18.7 MiB |  00m11s
 Fedora 43 - x86_64                     100% |   1.9 MiB/s |  35.4 MiB |  00m18s
Repositories loaded.
"#;

const FEDORA_44: &str = r#"Updating and loading repositories:
 Fedora 44 - x86_64 - Updates           100% |  17.2 KiB/s |  16.8 KiB |  00m01s
 Fedora 44 openh264 (From Cisco) - x86_ 100% |   1.0 KiB/s | 986.0   B |  00m01s
 Fedora 44 - x86_64                     100% |  22.2 KiB/s |  21.7 KiB |  00m01s
 A source with a much longer name than  ???% |   0.0   B/s |   0.0   B |  00m00s
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/two/repodata/repomd.xml [Failed to connect to 127.0.0.1 port 9 after 0 ms: Could not connect to server] - http://127.0.0.1:9/two/repodata/repomd.xml
>>> Curl error (6): Could not resolve hostname for http://no-such-host.invalid/two/repodata/repomd.xml [Could not resolve host: no-such-host.invalid] - http://no-such-host.invalid/two/repodata/repomd.xml
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/two/repodata/repomd.xml [Failed to connect to 127.0.0.1 port 9 after 0 ms: Could not connect to server] - http://127.0.0.1:9/two/repodata/repomd.xml
>>> Curl error (6): Could not resolve hostname for http://no-such-host.invalid/two/repodata/repomd.xml [Could not resolve host: no-such-host.invalid] - http://no-such-host.invalid/two/repodata/repomd.xml
>>> Usable URL not found
 QA down                                ???% |   0.0   B/s |   0.0   B |  00m00s
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/down/repodata/repomd.xml [Failed to connect to 127.0.0.1 port 9 after 0 ms: Could not connect to server] - http://127.0.0.1:9/down/repodata/repomd.xml
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/down/repodata/repomd.xml [Failed to connect to 127.0.0.1 port 9 after 0 ms: Could not connect to server] - http://127.0.0.1:9/down/repodata/repomd.xml
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/down/repodata/repomd.xml [Failed to connect to 127.0.0.1 port 9 after 0 ms: Could not connect to server] - http://127.0.0.1:9/down/repodata/repomd.xml
>>> Curl error (7): Could not connect to server for http://127.0.0.1:9/down/repodata/repomd.xml [Failed to connect to 127.0.0.1 port 9 after 0 ms: Could not connect to server] - http://127.0.0.1:9/down/repodata/repomd.xml
>>> Usable URL not found
Repositories loaded.
"#;

#[test]
fn a_source_that_was_not_reached_is_named_and_the_others_are_not() {
    for text in [FEDORA_43, FEDORA_44] {
        assert_eq!(
            repos_failed_from_output(text),
            ["A source with a much longer name than", "QA down"]
        );
    }
}

#[test]
fn a_source_that_answered_at_the_second_mirror_did_not_fail() {
    let text = " Fedora 44 - x86_64     100% |  22.2 KiB/s |  21.7 KiB |  00m01s\n\
                >>> Curl error (7): Could not connect to server for http://one.invalid\n";
    assert!(repos_failed_from_output(text).is_empty());
}
