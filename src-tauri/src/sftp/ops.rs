//! Creating, renaming and deleting, on either side.

use super::*;
use super::listing::collect_remote_tree_for_delete;
use super::session::get_session;

use anyhow::{Context, Result};
use russh_sftp::protocol::FileAttributes;

pub fn create_local_dir(path: &str) -> Result<()> {
    std::fs::create_dir(path).with_context(|| path.to_string())
}

pub fn delete_local(path: &str) -> Result<()> {
    // Not followed: a link is removed as itself, and one whose target has
    // gone can still be removed at all.
    let meta = std::fs::symlink_metadata(path).with_context(|| path.to_string())?;
    if meta.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
    .with_context(|| path.to_string())
}

pub fn rename_local(old_path: &str, new_path: &str) -> Result<()> {
    std::fs::rename(old_path, new_path).with_context(|| old_path.to_string())
}

pub async fn delete_remote(
    sftp_state: &SftpClientState,
    session_id: &str,
    path: &str,
    is_dir: bool,
) -> Result<()> {
    let sftp_arc = get_session(sftp_state, session_id).await?;

    if !is_dir {
        let sftp = sftp_arc.lock().await;
        return sftp.remove_file(path).await.with_context(|| path.to_string());
    }

    // remove_dir only works on an empty directory, so the tree has to come out
    // from the leaves upwards. The walk records a directory before its
    // descendants, so reversing the directory list deletes children first.
    let items = collect_remote_tree_for_delete(&sftp_arc, path).await?;
    let sftp = sftp_arc.lock().await;

    for item in items.iter().filter(|i| !i.is_dir) {
        let child = join_remote(path, &item.rel);
        sftp.remove_file(&child).await.with_context(|| child.to_string())?;
    }
    for item in items.iter().filter(|i| i.is_dir).rev() {
        let child = join_remote(path, &item.rel);
        sftp.remove_dir(&child).await.with_context(|| child.to_string())?;
    }
    sftp.remove_dir(path).await.with_context(|| path.to_string())
}

pub async fn rename_remote(
    sftp_state: &SftpClientState,
    session_id: &str,
    old_path: &str,
    new_path: &str,
) -> Result<()> {
    let sftp_arc = get_session(sftp_state, session_id).await?;
    let sftp = sftp_arc.lock().await;
    sftp.rename(old_path, new_path)
        .await
        .with_context(|| old_path.to_string())
}

pub async fn mkdir(
    sftp_state: &SftpClientState,
    session_id: &str,
    path: &str,
) -> Result<()> {
    let sftp_arc = get_session(sftp_state, session_id).await?;
    let sftp = sftp_arc.lock().await;
    sftp.create_dir(path).await.with_context(|| path.to_string())
}

pub async fn set_mode_remote(
    sftp_state: &SftpClientState,
    session_id: &str,
    path: &str,
    mode: u32,
) -> Result<()> {
    let sftp_arc = get_session(sftp_state, session_id).await?;
    let sftp = sftp_arc.lock().await;
    // `FileAttributes::default()` is not empty: it fills size, uid, gid and
    // both times with concrete values, and permissions with 0o777 | DIR. A
    // setstat built with `..Default::default()` here would truncate the
    // file, hand it to root and date it 1970. `empty()` is every field
    // `None`, so this touches only the bit the caller asked to change.
    let attrs = FileAttributes {
        permissions: Some(mode),
        ..FileAttributes::empty()
    };
    sftp.set_metadata(path, attrs).await.with_context(|| path.to_string())
}

/// chown by name. Both names are turned into numbers through the server's
/// own passwd and group before anything is sent, so a name the server does
/// not know is refused here rather than by a setstat that would have done
/// something else.
pub async fn set_owner_remote(
    sftp_state: &SftpClientState,
    session_id: &str,
    path: &str,
    user: &str,
    group: &str,
) -> Result<()> {
    let sftp_arc = get_session(sftp_state, session_id).await?;
    let sftp = sftp_arc.lock().await;
    let names = super::owners::remote_names(&sftp_state.names, session_id, &sftp).await;
    let (uid, gid) = super::owners::resolve(&names, user, group)?;
    // `empty()` for the same reason as in set_mode_remote.
    let attrs = FileAttributes {
        uid: Some(uid),
        gid: Some(gid),
        ..FileAttributes::empty()
    };
    sftp.set_metadata(path, attrs).await.with_context(|| path.to_string())
}

pub fn set_owner_local(path: &str, user: &str, group: &str) -> Result<()> {
    #[cfg(unix)]
    {
        let (uid, gid) = super::owners::local_ids(user, group)?;
        std::os::unix::fs::chown(path, Some(uid), Some(gid)).with_context(|| path.to_string())
    }
    #[cfg(not(unix))]
    {
        let _ = (path, user, group);
        Err(anyhow::anyhow!("This filesystem has no Unix owner to set"))
    }
}

pub fn set_mode_local(path: &str, mode: u32) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
            .with_context(|| path.to_string())
    }
    #[cfg(not(unix))]
    {
        let _ = (path, mode);
        Err(anyhow::anyhow!("This filesystem has no Unix permission bits to set"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The point of carrying anyhow contexts rather than flattening to a
    /// string: `CmdError` renders with `{e:#}`, so the path the operation was
    /// working on reaches the user instead of a bare "No such file".
    #[test]
    fn a_failure_names_the_path_it_was_working_on() {
        let missing = "/nonexistent-bifrossh-test-dir/inner";

        let e = list_local(missing).unwrap_err();
        let shown = format!("{e:#}");
        assert!(shown.contains(missing), "listing: {shown}");
        // On the cause itself rather than on how it reads: the OS wording
        // differs ("No such file or directory" against "The system cannot find
        // the path specified"), and what matters is that the context wrapped
        // the original error rather than replacing it.
        assert_eq!(
            e.root_cause().downcast_ref::<std::io::Error>().map(|io| io.kind()),
            Some(std::io::ErrorKind::NotFound),
            "listing lost the cause: {shown}"
        );

        let e = delete_local(missing).unwrap_err();
        assert!(format!("{e:#}").contains(missing), "delete: {e:#}");

        let e = create_local_dir(missing).unwrap_err();
        assert!(format!("{e:#}").contains(missing), "mkdir: {e:#}");
    }
}
