//! Reading a directory, on either side, and walking a tree of them.

use super::*;
use super::session::get_session;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::SystemTime;

use anyhow::{anyhow, Context, Result};
use tokio::sync::Mutex;
use russh_sftp::client::SftpSession;

/// Arithmetic on a permission bitmask, not a filesystem call, so it applies
/// to a remote listing from a Windows client just as it does locally.
fn format_mode(mode: u32) -> String {
    let bits = [
        (0o400, 'r'), (0o200, 'w'), (0o100, 'x'),
        (0o040, 'r'), (0o020, 'w'), (0o010, 'x'),
        (0o004, 'r'), (0o002, 'w'), (0o001, 'x'),
    ];
    let prefix = if mode & 0o040000 != 0 { 'd' } else { '-' };
    let s: String = bits.iter().map(|(m, c)| if mode & m != 0 { *c } else { '-' }).collect();
    format!("{}{}", prefix, s)
}

fn file_kind(name: &str, is_dir: bool) -> String {
    if is_dir { return "folder".into(); }
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    match ext.as_str() {
        "rs" => "Rust Source",
        "ts" | "tsx" => "TypeScript",
        "js" | "jsx" => "JavaScript",
        "py" => "Python Script",
        "sh" | "bash" | "zsh" => "Shell Script",
        "txt" | "md" => "Text",
        "pdf" => "PDF",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" => "Image",
        "zip" | "tar" | "gz" | "bz2" | "xz" | "7z" => "Archive",
        "json" => "JSON",
        "toml" | "yaml" | "yml" => "Config",
        "c" | "h" => "C Source",
        "cpp" | "hpp" => "C++ Source",
        "go" => "Go Source",
        "html" | "htm" => "HTML",
        "css" | "scss" => "Stylesheet",
        _ => "Document",
    }.into()
}

/// Whether the browser should keep this out of the list unless asked for.
///
/// A leading dot on both platforms: it is the convention the remote side uses,
/// and a dotfile that reached a Windows disk came from something that meant it
/// to be hidden.
///
/// On Windows also the Hidden and System attributes, which is what Explorer
/// honours and the only thing marking `desktop.ini`, the file Windows drops in
/// every folder whose icon or name it has customised. Without this the panel
/// showed one in every single directory.
#[cfg(windows)]
fn is_hidden(name: &str, meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    // FILE_ATTRIBUTE_HIDDEN and FILE_ATTRIBUTE_SYSTEM. Spelled out rather than
    // pulled from the windows crate, which would mean another feature for two
    // integers that have not changed since Windows 95.
    const HIDDEN: u32 = 0x0000_0002;
    const SYSTEM: u32 = 0x0000_0004;
    name.starts_with('.') || meta.file_attributes() & (HIDDEN | SYSTEM) != 0
}

#[cfg(not(windows))]
fn is_hidden(name: &str, _meta: &fs::Metadata) -> bool {
    name.starts_with('.')
}

/// The parent of a remote path.
///
/// String work rather than `Path::parent`, because `std::path` is this
/// machine's idea of a path, not the server's. On Windows it treats a
/// backslash as a separator, so a remote directory with one in its name would
/// have its ".." row point somewhere that does not exist.
pub(super) fn parent_remote(path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    match trimmed.rfind('/') {
        Some(0) | None => "/".to_string(),
        Some(cut) => trimmed[..cut].to_string(),
    }
}

/// Where the user's own files are: the home directory, or on Android the
/// shared storage that a file manager opens on. Android has no home for an
/// app, and its own directory is private, so it was "/", which the app is
/// not allowed to list.
pub fn user_files_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "android")]
    {
        // Each Android user has their own; the user is the uid's hundred
        // thousands, as Android numbers them.
        // SAFETY: getuid cannot fail and touches no memory of ours.
        let user = unsafe { libc::getuid() } / 100_000;
        Some(std::path::PathBuf::from(format!("/storage/emulated/{user}")))
    }
    #[cfg(not(target_os = "android"))]
    {
        dirs::home_dir()
    }
}

pub fn get_local_home() -> String {
    user_files_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("/"))
        .to_string_lossy()
        .into_owned()
}

pub fn list_local(path: &str) -> Result<Vec<FileEntry>> {
    let path_obj = if path.is_empty() || path == "~" {
        user_files_dir().unwrap_or_else(|| std::path::PathBuf::from("/"))
    } else {
        std::path::PathBuf::from(path)
    };

    let path_str = path_obj.to_string_lossy().into_owned();
    let read = fs::read_dir(&path_obj).with_context(|| path_str.to_string())?;

    let mut entries: Vec<FileEntry> = Vec::new();
    let parent = path_obj
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .filter(|p| *p != path_str);

    for e in read {
        let Ok(e) = e else { continue; };
        // DirEntry::metadata does not traverse links, so a link to a directory
        // reported is_dir false and a size of zero: it listed as an empty
        // file that could not be opened. What the user wants to see is what
        // the link points at, so it is followed here.
        //
        // Not so for `hidden`, which stays with the link's own metadata. On
        // Windows the hidden and system attributes sit on the junction rather
        // than on its target, and that is what keeps My Music and My Pictures
        // out of an ordinary listing of the user's profile.
        let Ok(link_meta) = e.metadata() else { continue; };
        let symlink = link_meta.file_type().is_symlink();
        // A broken link keeps the link's own metadata rather than dropping out
        // of the listing, so it can still be seen and deleted.
        let meta = match symlink {
            true => fs::metadata(e.path()).unwrap_or_else(|_| link_meta.clone()),
            false => link_meta.clone(),
        };
        let name = e.file_name().to_string_lossy().into_owned();
        let is_dir = meta.is_dir();
        let size = if is_dir { 0 } else { meta.len() };
        let modified = meta.modified().ok()
            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
            .map(|d| d.as_secs());

        #[cfg(unix)]
        let (mode, permissions, uid, gid, owner) = {
            use std::os::unix::fs::{MetadataExt, PermissionsExt};
            let full = meta.permissions().mode();
            let (uid, gid) = (meta.uid(), meta.gid());
            (Some(full & 0o7777), format_mode(full), Some(uid), Some(gid), super::owners::local_owner(uid, gid))
        };
        #[cfg(not(unix))]
        let (mode, permissions, uid, gid, owner): (Option<u32>, String, Option<u32>, Option<u32>, String) =
            (None, String::new(), None, None, String::new());

        let kind = file_kind(&name, is_dir);
        let file_path = path_obj.join(&name).to_string_lossy().into_owned();

        let hidden = is_hidden(&name, &link_meta);
        entries.push(FileEntry { name, path: file_path, is_dir, size, modified, permissions, mode, uid, gid, owner, kind, hidden, symlink });
    }

    Ok(finish_listing(parent, entries))
}

/// A listing in the order the panel shows it: folders first, then names
/// without regard to case, under a `..` row when there is a parent to go to.
///
/// Shared by both sides. Each used to push `..` first and sort from index 1,
/// which at the root, with no `..`, left the first entry out of the sort.
fn finish_listing(parent: Option<String>, mut entries: Vec<FileEntry>) -> Vec<FileEntry> {
    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    if let Some(parent) = parent {
        entries.insert(0, FileEntry {
            name: "..".into(),
            path: parent,
            is_dir: true,
            size: 0,
            modified: None,
            permissions: String::new(),
            mode: None,
            uid: None,
            gid: None,
            owner: String::new(),
            kind: "folder".into(),
            hidden: false,
            symlink: false,
        });
    }
    entries
}

pub async fn get_remote_home(sftp_state: &SftpClientState, session_id: &str) -> Result<String> {
    let sftp_arc = get_session(sftp_state, session_id).await?;
    let sftp = sftp_arc.lock().await;
    sftp.canonicalize(".")
        .await
        .context("Could not find the home directory on the server")
}

pub async fn list_remote(
    sftp_state: &SftpClientState,
    session_id: &str,
    path: &str,
) -> Result<Vec<FileEntry>> {
    let sftp_arc = get_session(sftp_state, session_id).await?;
    let sftp = sftp_arc.lock().await;

    let dir_entries = sftp.read_dir(path).await?;
    let names = super::owners::remote_names(&sftp_state.names, session_id, &sftp).await;

    let mut entries: Vec<FileEntry> = Vec::new();
    let parent = (path != "/").then(|| parent_remote(path));

    for entry in dir_entries {
        let name = entry.file_name();
        if name == "." || name == ".." { continue; }
        let file_path = if path == "/" { format!("/{}", name) }
            else { format!("{}/{}", path.trim_end_matches('/'), name) };

        // READDIR answers with the equivalent of lstat, so a link to a
        // directory arrives as a zero length file. One extra round trip per
        // link resolves it, and only for entries that are links: a directory
        // holding none costs nothing. `metadata` is stat and
        // `symlink_metadata` is lstat, the same names std uses.
        let link_meta = entry.metadata();
        let symlink = link_meta.file_type().is_symlink();
        let meta = match symlink {
            // A link the server will not stat, broken or pointing somewhere
            // it will not follow, keeps what READDIR said rather than
            // dropping out of the listing.
            true => sftp.metadata(&file_path).await.unwrap_or(link_meta),
            false => link_meta,
        };

        let is_dir = meta.is_dir();
        let size = meta.len();
        let modified = meta.modified().ok()
            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
            .map(|d| d.as_secs());
        let mode = meta.permissions;
        let permissions = mode.map(format_mode).unwrap_or_default();
        let kind = file_kind(&name, is_dir);

        let hidden = name.starts_with('.');
        let (uid, gid) = (meta.uid, meta.gid);
        let owner = names.owner(uid, gid);
        entries.push(FileEntry { name, path: file_path, is_dir, size, modified, permissions, mode: mode.map(|m| m & 0o7777), uid, gid, owner, kind, hidden, symlink });
    }

    Ok(finish_listing(parent, entries))
}

/// Walks a local directory tree, yielding paths relative to `root`.
///
/// A directory is always recorded before any of its descendants, which callers
/// rely on to create parents first and to delete children first.
///
/// Symlinks are recorded as skipped rather than followed: a link pointing at an
/// ancestor would otherwise recurse until the disk fills.
pub(super) fn collect_local_tree(root: &Path) -> Result<(Vec<TreeItem>, u32)> {
    let mut items = Vec::new();
    let mut skipped = 0u32;
    let mut queue: Vec<(std::path::PathBuf, String, usize)> =
        vec![(root.to_path_buf(), String::new(), 0)];

    while let Some((dir, rel, depth)) = queue.pop() {
        if depth >= MAX_DEPTH {
            return Err(anyhow!("Directory nesting deeper than {} levels", MAX_DEPTH));
        }
        let entries = fs::read_dir(&dir).with_context(|| dir.display().to_string())?;
        for entry in entries {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let child_rel = if rel.is_empty() { name.clone() } else { format!("{}/{}", rel, name) };

            // symlink_metadata so a link is seen as a link, not its target.
            let meta = entry.metadata()?;
            let link = fs::symlink_metadata(entry.path())
                .map(|m| m.file_type().is_symlink())
                .unwrap_or(false);

            if link {
                skipped += 1;
            } else if meta.is_dir() {
                items.push(TreeItem { rel: child_rel.clone(), is_dir: true, size: 0 });
                queue.push((entry.path(), child_rel, depth + 1));
            } else if meta.is_file() {
                items.push(TreeItem { rel: child_rel, is_dir: false, size: meta.len() });
            }
        }
    }
    Ok((items, skipped))
}

/// Remote equivalent of `collect_local_tree`.
///
/// Unlike the local walk, the names here arrive over the wire rather than from
/// a filesystem, so they are checked with `is_safe_name` before being joined.
pub(super) async fn collect_remote_tree(
    sftp_arc: &Arc<Mutex<SftpSession>>,
    root: &str,
) -> Result<(Vec<TreeItem>, u32)> {
    walk_remote_tree(sftp_arc, root, false).await
}

/// Everything under `root` that has to go for `root` itself to be removed:
/// links included, as entries of their own that are never followed, and
/// names a copy would refuse, since one is never written anywhere here.
/// Anything left out would leave the directory not empty.
pub(super) async fn collect_remote_tree_for_delete(
    sftp_arc: &Arc<Mutex<SftpSession>>,
    root: &str,
) -> Result<Vec<TreeItem>> {
    Ok(walk_remote_tree(sftp_arc, root, true).await?.0)
}

async fn walk_remote_tree(
    sftp_arc: &Arc<Mutex<SftpSession>>,
    root: &str,
    for_delete: bool,
) -> Result<(Vec<TreeItem>, u32)> {
    let mut items = Vec::new();
    let mut skipped = 0u32;
    let mut queue: Vec<(String, String, usize)> = vec![(root.to_string(), String::new(), 0)];

    while let Some((dir, rel, depth)) = queue.pop() {
        if depth >= MAX_DEPTH {
            return Err(anyhow!("Directory nesting deeper than {} levels", MAX_DEPTH));
        }
        let read = {
            let sftp = sftp_arc.lock().await;
            sftp.read_dir(&dir).await.with_context(|| dir.to_string())?
        };
        for entry in read {
            let name = entry.file_name();
            // Counted rather than refused: one unusable name should not cost
            // the user the rest of a directory they asked for, which is how
            // symlinks are already handled below.
            // A delete only has to name the entry to the server, so only a
            // name that is not one entry at all is passed over.
            let usable = if for_delete {
                !name.is_empty() && name != "." && name != ".." && !name.contains('/') && !name.contains('\0')
            } else {
                is_safe_name(&name)
            };
            if !usable {
                skipped += 1;
                continue;
            }
            let child_rel = if rel.is_empty() { name.clone() } else { format!("{}/{}", rel, name) };
            let file_type = entry.file_type();

            if file_type.is_symlink() {
                if for_delete {
                    // Removed as the link it is, never followed.
                    items.push(TreeItem { rel: child_rel, is_dir: false, size: 0 });
                } else {
                    skipped += 1;
                }
            } else if file_type.is_dir() {
                items.push(TreeItem { rel: child_rel.clone(), is_dir: true, size: 0 });
                queue.push((join_remote(&dir, &name), child_rel, depth + 1));
            } else {
                items.push(TreeItem { rel: child_rel, is_dir: false, size: entry.metadata().size.unwrap_or(0) });
            }
        }
    }
    Ok((items, skipped))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str, is_dir: bool) -> FileEntry {
        FileEntry {
            name: name.into(), path: format!("/{name}"), is_dir, size: 0, modified: None,
            permissions: String::new(), mode: None, uid: None, gid: None, owner: String::new(),
            kind: String::new(), hidden: false, symlink: false,
        }
    }

    /// At the root there is no `..`, and the first entry is sorted like the
    /// rest rather than left where the directory listed it.
    #[test]
    fn a_listing_sorts_every_entry_with_or_without_a_parent() {
        let names = |v: Vec<FileEntry>| v.into_iter().map(|e| e.name).collect::<Vec<_>>();
        let raw = || vec![entry("zeta", false), entry("Beta", true), entry("alpha", false), entry("etc", true)];
        assert_eq!(names(finish_listing(None, raw())), ["Beta", "etc", "alpha", "zeta"]);
        assert_eq!(names(finish_listing(Some("/".into()), raw())), ["..", "Beta", "etc", "alpha", "zeta"]);
    }

    struct TempTree(std::path::PathBuf);
    impl Drop for TempTree {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn temp_tree(name: &str) -> TempTree {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir()
            .join(format!("bifrossh-tree-{}-{}-{}", std::process::id(), name, id));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        TempTree(dir)
    }

    #[test]
    fn walks_nested_directories() {
        let t = temp_tree("nested");
        let root = t.0.join("src");
        fs::create_dir_all(root.join("a/b")).unwrap();
        fs::write(root.join("top.txt"), b"1").unwrap();
        fs::write(root.join("a/mid.txt"), b"2").unwrap();
        fs::write(root.join("a/b/deep.txt"), b"3").unwrap();

        let (items, skipped) = collect_local_tree(&root).unwrap();
        assert_eq!(skipped, 0);

        let mut files: Vec<&str> = items.iter().filter(|i| !i.is_dir).map(|i| i.rel.as_str()).collect();
        files.sort();
        assert_eq!(files, vec!["a/b/deep.txt", "a/mid.txt", "top.txt"]);

        let mut dirs: Vec<&str> = items.iter().filter(|i| i.is_dir).map(|i| i.rel.as_str()).collect();
        dirs.sort();
        assert_eq!(dirs, vec!["a", "a/b"]);
    }

    /// Callers create parents before children and delete children before
    /// parents, both of which depend on this ordering.
    #[test]
    fn parents_are_recorded_before_their_children() {
        let t = temp_tree("order");
        let root = t.0.join("src");
        fs::create_dir_all(root.join("x/y/z")).unwrap();
        fs::write(root.join("x/y/z/f.txt"), b"1").unwrap();

        let (items, _) = collect_local_tree(&root).unwrap();
        let pos = |rel: &str| items.iter().position(|i| i.rel == rel).unwrap();

        assert!(pos("x") < pos("x/y"));
        assert!(pos("x/y") < pos("x/y/z"));
        assert!(pos("x/y/z") < pos("x/y/z/f.txt"));
    }

    /// `Path::parent` would be this machine's answer, not the server's.
    #[test]
    fn a_remote_parent_is_worked_out_the_way_the_server_spells_paths() {
        assert_eq!(parent_remote("/home/a/b"), "/home/a");
        assert_eq!(parent_remote("/home/a/"), "/home");
        assert_eq!(parent_remote("/home"), "/");
        assert_eq!(parent_remote("/"), "/");
        // A backslash is an ordinary character in a POSIX name, and on Windows
        // Path::parent would have cut the path here.
        assert_eq!(parent_remote("/home/a\\b/c"), "/home/a\\b");
    }

    /// A link pointing at an ancestor would otherwise be walked forever.
    #[test]
    #[cfg(unix)]
    fn symlinks_are_skipped_not_followed() {
        let t = temp_tree("symlink");
        let root = t.0.join("src");
        fs::create_dir_all(root.join("real")).unwrap();
        fs::write(root.join("real/f.txt"), b"1").unwrap();
        std::os::unix::fs::symlink(&root, root.join("loop")).unwrap();
        std::os::unix::fs::symlink(root.join("real/f.txt"), root.join("link.txt")).unwrap();

        let (items, skipped) = collect_local_tree(&root).unwrap();

        assert_eq!(skipped, 2, "both the directory loop and the file link are skipped");
        assert!(
            !items.iter().any(|i| i.rel.starts_with("loop")),
            "the loop must not be entered"
        );
        assert!(items.iter().any(|i| i.rel == "real/f.txt"));
    }

    /// A link to a directory used to list as a zero length file, because
    /// DirEntry::metadata does not traverse links. On Windows the same thing
    /// made My Music and My Pictures, which are junctions, look like empty
    /// files in the user's profile.
    #[cfg(unix)]
    #[test]
    fn a_link_to_a_directory_lists_as_a_directory() {
        let tree = temp_tree("link-dir");
        fs::create_dir(tree.0.join("real")).unwrap();
        fs::write(tree.0.join("real/inside.txt"), b"hello").unwrap();
        std::os::unix::fs::symlink(tree.0.join("real"), tree.0.join("link")).unwrap();

        let entries = list_local(&tree.0.to_string_lossy()).unwrap();
        let link = entries.iter().find(|e| e.name == "link").expect("the link is listed");

        assert!(link.is_dir, "a link to a directory is a directory");
        assert_eq!(link.kind, "folder");
        assert!(link.symlink, "and it is still known to be a link");

        let real = entries.iter().find(|e| e.name == "real").unwrap();
        assert!(real.is_dir);
        assert!(!real.symlink, "the directory itself is not a link");
    }

    /// The target's size and type, so a link is as useful in the listing as
    /// what it points at.
    #[cfg(unix)]
    #[test]
    fn a_link_to_a_file_carries_the_target_size() {
        let tree = temp_tree("link-file");
        fs::write(tree.0.join("real.txt"), b"0123456789").unwrap();
        std::os::unix::fs::symlink(tree.0.join("real.txt"), tree.0.join("link.txt")).unwrap();

        let entries = list_local(&tree.0.to_string_lossy()).unwrap();
        let link = entries.iter().find(|e| e.name == "link.txt").unwrap();

        assert!(!link.is_dir);
        assert_eq!(link.size, 10, "the target's size, not the link's");
        assert!(link.symlink);
    }

    /// Following the link must not be able to remove an entry from the
    /// listing, or a broken link would become impossible to see and delete.
    #[cfg(unix)]
    #[test]
    fn a_broken_link_is_still_listed() {
        let tree = temp_tree("link-broken");
        std::os::unix::fs::symlink(tree.0.join("gone"), tree.0.join("dangling")).unwrap();

        let entries = list_local(&tree.0.to_string_lossy()).unwrap();
        let link = entries.iter().find(|e| e.name == "dangling").expect("a broken link is listed");

        assert!(!link.is_dir, "nothing is known about a target that is not there");
        assert!(link.symlink);
    }

    #[test]
    fn format_mode_reads_owner_group_other() {
        assert_eq!(format_mode(0o100644), "-rw-r--r--");
        assert_eq!(format_mode(0o100755), "-rwxr-xr-x");
        assert_eq!(format_mode(0o040755), "drwxr-xr-x");
    }

    /// Setuid, setgid and sticky are not among the nine bits this prints; a
    /// mode carrying them still shows the ordinary permission letters rather
    /// than garbage or a panic.
    #[test]
    fn format_mode_ignores_bits_outside_the_nine_it_prints() {
        assert_eq!(format_mode(0o104755), "-rwxr-xr-x");
        assert_eq!(format_mode(0o102755), "-rwxr-xr-x");
        assert_eq!(format_mode(0o101755), "-rwxr-xr-x");
    }

    #[test]
    fn an_empty_directory_walks_cleanly() {
        let t = temp_tree("empty");
        let root = t.0.join("src");
        fs::create_dir_all(&root).unwrap();

        let (items, skipped) = collect_local_tree(&root).unwrap();
        assert!(items.is_empty());
        assert_eq!(skipped, 0);
    }
}
