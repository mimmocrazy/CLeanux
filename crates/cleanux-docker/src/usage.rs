//! What Docker is holding on disk, and how much of it is actually reclaimable.
//!
//! `GET /system/df` is the daemon's own accounting, the same figures `docker system df` prints.
//! Reading it rather than walking `/var/lib/docker` is not laziness: that directory needs root,
//! and its layout is an implementation detail that has changed between storage drivers more
//! than once. The daemon knows what its own layers cost.
//!
//! Two honesty problems live in this data and are handled rather than smoothed over:
//!
//! - **A volume's size can be unknown.** `UsageData` is `null` unless the caller asked for it,
//!   and even then some drivers report `-1`. An unknown size is [`None`], counted in
//!   [`Reclaimable::sizes_unknown`], and rendered as "size unknown" — not as `0 B`, which would
//!   quietly understate what a prune is about to remove.
//! - **Image sizes overlap.** Two images built from the same base share those layers, and
//!   deleting one frees only what it does not share. Both figures are carried, and the dialog
//!   promises the exclusive one.

use serde::{Deserialize, Serialize};

use crate::DockerError;

/// A volume no container references.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DanglingVolume {
    pub name: String,
    pub driver: String,
    pub mountpoint: String,
    /// `None` when the daemon did not report a usable size.
    pub size_bytes: Option<u64>,
}

/// An image nothing is using.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UnusedImage {
    pub id: String,
    /// `["<none>:<none>"]` becomes empty: the UI says "untagged", which is what it means.
    pub tags: Vec<String>,
    /// Everything the image is made of, shared layers included.
    pub size_bytes: u64,
    /// What other images also use — deleting this image does **not** free it.
    pub shared_bytes: u64,
    /// The part that is only in this image. This is what a deletion actually reclaims.
    pub exclusive_bytes: u64,
    /// An image left behind by an interrupted or superseded build: no repository, no tag.
    pub dangling: bool,
    pub created_epoch: i64,
}

/// One builder cache record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BuildCacheEntry {
    pub id: String,
    pub description: String,
    pub size_bytes: u64,
    pub in_use: bool,
    pub shared: bool,
    pub last_used_epoch: Option<i64>,
}

/// The build cache as a whole.
///
/// Unlike volumes and images, this cannot be removed one record at a time: the API offers
/// `POST /build/prune` and nothing else. The consequence is stated in the UI rather than
/// papered over — this is the one place in the phase where the confirmation cannot promise an
/// exact list, only a total the daemon reported a moment ago.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BuildCache {
    pub entries: Vec<BuildCacheEntry>,
    /// Records not currently referenced by a build — what a prune would take.
    pub reclaimable_bytes: u64,
    /// Records an in-flight or cached build still refers to.
    pub in_use_bytes: u64,
}

/// Everything the cleanup section offers, with what it could not measure counted.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reclaimable {
    pub volumes: Vec<DanglingVolume>,
    pub images: Vec<UnusedImage>,
    pub build_cache: BuildCache,
    /// How many items the daemon gave no usable size for.
    pub sizes_unknown: usize,
}

impl Reclaimable {
    /// What ticking everything with a known size would free.
    ///
    /// Images contribute their **exclusive** bytes: the shared part stays on disk for whichever
    /// other image needs it, and counting it here would promise space that will not appear.
    #[must_use]
    pub fn total_known_bytes(&self) -> u64 {
        let volumes: u64 = self.volumes.iter().filter_map(|v| v.size_bytes).sum();
        let images: u64 = self.images.iter().map(|i| i.exclusive_bytes).sum();
        volumes
            .saturating_add(images)
            .saturating_add(self.build_cache.reclaimable_bytes)
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.volumes.is_empty() && self.images.is_empty() && self.build_cache.reclaimable_bytes == 0
    }
}

/// Parses `GET /system/df` into the reclaimable set.
///
/// # Errors
///
/// Returns [`DockerError::Parse`] if `json` is not valid JSON or is not an object.
pub fn parse_system_df(json: &[u8]) -> Result<Reclaimable, DockerError> {
    let value: serde_json::Value = serde_json::from_slice(json)
        .map_err(|error| DockerError::Parse(format!("system df: {error}")))?;
    if !value.is_object() {
        return Err(DockerError::Parse("system df is not an object".into()));
    }

    let mut sizes_unknown = 0usize;
    let volumes = parse_volumes(value.get("Volumes"), &mut sizes_unknown);
    let images = parse_images(value.get("Images"));
    let build_cache = parse_build_cache(value.get("BuildCache"));

    Ok(Reclaimable {
        volumes,
        images,
        build_cache,
        sizes_unknown,
    })
}

fn parse_volumes(
    value: Option<&serde_json::Value>,
    sizes_unknown: &mut usize,
) -> Vec<DanglingVolume> {
    let Some(array) = value.and_then(|value| value.as_array()) else {
        return Vec::new();
    };

    let mut volumes: Vec<DanglingVolume> = array
        .iter()
        .filter_map(|entry| {
            let usage = entry.get("UsageData");
            // RefCount is how many containers reference the volume. A volume in use is not
            // offered for deletion at all, and an unknown ref count (-1) is treated as "in
            // use": guessing the other way would offer to delete somebody's database.
            let ref_count = usage
                .and_then(|usage| usage.get("RefCount"))
                .and_then(serde_json::Value::as_i64)
                .unwrap_or(-1);
            if ref_count != 0 {
                return None;
            }

            let size_bytes = usage
                .and_then(|usage| usage.get("Size"))
                .and_then(serde_json::Value::as_i64)
                .and_then(|size| u64::try_from(size).ok());
            if size_bytes.is_none() {
                *sizes_unknown += 1;
            }

            Some(DanglingVolume {
                name: entry.get("Name")?.as_str()?.to_string(),
                driver: entry
                    .get("Driver")
                    .and_then(|driver| driver.as_str())
                    .unwrap_or("local")
                    .to_string(),
                mountpoint: entry
                    .get("Mountpoint")
                    .and_then(|path| path.as_str())
                    .unwrap_or_default()
                    .to_string(),
                size_bytes,
            })
        })
        .collect();

    // Biggest first: the reason somebody opened this section.
    volumes.sort_by_key(|volume| std::cmp::Reverse(volume.size_bytes.unwrap_or(0)));
    volumes
}

fn parse_images(value: Option<&serde_json::Value>) -> Vec<UnusedImage> {
    let Some(array) = value.and_then(|value| value.as_array()) else {
        return Vec::new();
    };

    let mut images: Vec<UnusedImage> = array
        .iter()
        .filter_map(|entry| {
            // `Containers` counts containers built on this image, stopped ones included. Only
            // zero means nothing would break.
            if entry
                .get("Containers")
                .and_then(serde_json::Value::as_i64)
                .unwrap_or(-1)
                != 0
            {
                return None;
            }

            let tags: Vec<String> = entry
                .get("RepoTags")
                .and_then(|tags| tags.as_array())
                .map(|tags| {
                    tags.iter()
                        .filter_map(|tag| tag.as_str())
                        .filter(|tag| *tag != "<none>:<none>" && !tag.is_empty())
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();

            let size_bytes = entry
                .get("Size")
                .and_then(serde_json::Value::as_i64)
                .and_then(|size| u64::try_from(size).ok())
                .unwrap_or(0);
            let shared_bytes = entry
                .get("SharedSize")
                .and_then(serde_json::Value::as_i64)
                .and_then(|size| u64::try_from(size).ok())
                .unwrap_or(0);

            Some(UnusedImage {
                id: entry.get("Id")?.as_str()?.to_string(),
                dangling: tags.is_empty(),
                tags,
                size_bytes,
                shared_bytes,
                exclusive_bytes: size_bytes.saturating_sub(shared_bytes),
                created_epoch: entry
                    .get("Created")
                    .and_then(serde_json::Value::as_i64)
                    .unwrap_or(0),
            })
        })
        .collect();

    images.sort_by(|a, b| {
        // Untagged build leftovers first — they are the ones nobody meant to keep — then by
        // what deleting them would actually free.
        b.dangling
            .cmp(&a.dangling)
            .then(b.exclusive_bytes.cmp(&a.exclusive_bytes))
    });
    images
}

fn parse_build_cache(value: Option<&serde_json::Value>) -> BuildCache {
    let Some(array) = value.and_then(|value| value.as_array()) else {
        return BuildCache::default();
    };

    let mut cache = BuildCache::default();
    for entry in array {
        let size_bytes = entry
            .get("Size")
            .and_then(serde_json::Value::as_i64)
            .and_then(|size| u64::try_from(size).ok())
            .unwrap_or(0);
        let in_use = entry
            .get("InUse")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);

        if in_use {
            cache.in_use_bytes = cache.in_use_bytes.saturating_add(size_bytes);
        } else {
            cache.reclaimable_bytes = cache.reclaimable_bytes.saturating_add(size_bytes);
        }

        cache.entries.push(BuildCacheEntry {
            id: entry
                .get("ID")
                .and_then(|id| id.as_str())
                .unwrap_or_default()
                .to_string(),
            description: entry
                .get("Description")
                .and_then(|text| text.as_str())
                .unwrap_or_default()
                .to_string(),
            size_bytes,
            in_use,
            shared: entry
                .get("Shared")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false),
            last_used_epoch: entry
                .get("LastUsedAt")
                .and_then(|value| value.as_str())
                .and_then(parse_rfc3339_epoch),
        });
    }

    cache
        .entries
        .sort_by_key(|entry| std::cmp::Reverse(entry.size_bytes));
    cache
}

/// Turns Docker's RFC 3339 timestamps into an epoch, well enough to sort by.
///
/// No date crate for this: the only consumer is ordering and a relative "3 days ago", and a
/// dependency whose changelog has to be watched is a poor trade for that. Anything unparseable
/// is `None`, which the UI shows as an unknown date rather than as 1970.
fn parse_rfc3339_epoch(text: &str) -> Option<i64> {
    // 2024-05-11T09:31:02.123456789Z
    let (date, rest) = text.split_once('T')?;
    let mut date_parts = date.split('-');
    let year: i64 = date_parts.next()?.parse().ok()?;
    let month: i64 = date_parts.next()?.parse().ok()?;
    let day: i64 = date_parts.next()?.parse().ok()?;

    let time = rest.split(['.', 'Z', '+']).next()?;
    let mut time_parts = time.split(':');
    let hour: i64 = time_parts.next()?.parse().ok()?;
    let minute: i64 = time_parts.next()?.parse().ok()?;
    let second: i64 = time_parts.next().unwrap_or("0").parse().ok()?;

    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }

    // Days since the epoch, by the civil-from-days algorithm — integer arithmetic, no leap
    // second, no timezone. Docker stamps these in UTC.
    let year_adjusted = if month <= 2 { year - 1 } else { year };
    let era = if year_adjusted >= 0 {
        year_adjusted
    } else {
        year_adjusted - 399
    } / 400;
    let year_of_era = year_adjusted - era * 400;
    let day_of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let days = era * 146_097 + day_of_era - 719_468;

    Some(days * 86_400 + hour * 3_600 + minute * 60 + second)
}
