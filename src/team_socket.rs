//! Socket-only routes use a provisioned, owner-controlled directory as their access boundary.
use std::{
    fs, io,
    os::unix::fs::{FileTypeExt, MetadataExt, PermissionsExt},
    path::{Path, PathBuf},
};
use tokio::net::UnixListener;

pub(crate) struct SocketFile {
    path: PathBuf,
    dev: u64,
    ino: u64,
}

impl Drop for SocketFile {
    fn drop(&mut self) {
        if fs::symlink_metadata(&self.path)
            .is_ok_and(|m| m.file_type().is_socket() && m.dev() == self.dev && m.ino() == self.ino)
        {
            let _ = fs::remove_file(&self.path);
        }
    }
}

pub(crate) fn bind(path: &Path, mode: u32) -> io::Result<(UnixListener, SocketFile)> {
    let parent = path
        .parent()
        .filter(|p| p.is_absolute() && path.file_name().is_some())
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "expected an absolute socket path",
            )
        })?;
    let parent = parent.canonicalize()?;
    let dir = fs::metadata(&parent)?;
    // SAFETY: geteuid has no arguments and does not mutate process state.
    let uid = unsafe { libc::geteuid() };
    if !dir.is_dir() || dir.uid() != uid || dir.mode() & 0o027 != 0 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "socket directory must be owned by the server, without group write or permissions for others",
        ));
    }
    let path = parent.join(path.file_name().expect("validated socket name"));
    // Never unlink a stale path here: a second process may still own it.
    let listener = UnixListener::bind(&path)?;
    let socket = fs::symlink_metadata(&path)?;
    let file = SocketFile {
        path,
        dev: socket.dev(),
        ino: socket.ino(),
    };
    // The parent prevents unintended peers reaching the socket before chmod.
    fs::set_permissions(&file.path, fs::Permissions::from_mode(mode))?;
    Ok((listener, file))
}
