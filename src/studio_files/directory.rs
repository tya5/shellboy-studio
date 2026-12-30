//! Open each untrusted component relative to a directory handle. Neither the
//! catalogue nor selection re-resolves a checked name through a pathname.
use std::{fs::File, io, path::Path};

pub(crate) struct Directory(File);

impl Directory {
    pub(crate) fn studio(data: &Path) -> io::Result<Self> {
        let root = platform::root(data)?;
        platform::child(&root, "studio", true).map(Self)
    }

    pub(crate) fn open(data: &Path, kind: super::Kind) -> io::Result<Option<Self>> {
        // Keep a missing data root distinct from a missing proposal directory.
        let root = platform::root(data)?;
        match platform::child(&root, "studio", true)
            .and_then(|studio| platform::child(&studio, kind.directory(), true))
        {
            Ok(dir) => Ok(Some(Self(dir))),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(err),
        }
    }

    pub(super) fn file(&self, name: &str) -> io::Result<File> {
        let file = platform::child(&self.0, name, false)?;
        if !file.metadata()?.is_file() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(file)
    }

    pub(crate) fn names(&self, limit: usize) -> io::Result<Vec<String>> {
        platform::names(&self.0, limit)
    }
}

fn push_name(names: &mut Vec<String>, name: Option<String>, limit: usize) -> io::Result<()> {
    if matches!(name.as_deref(), Some("." | "..")) {
        return Ok(());
    }
    if names.len() == limit {
        return Err(io::Error::other("layout directory limit"));
    }
    names.push(name.unwrap_or_default());
    Ok(())
}

#[cfg(unix)]
mod platform {
    use super::*;
    use std::{
        ffi::{CStr, CString},
        os::fd::{AsRawFd, FromRawFd, IntoRawFd},
        os::unix::fs::OpenOptionsExt,
    };

    pub(super) fn root(data: &Path) -> io::Result<File> {
        File::options()
            .read(true)
            .custom_flags(libc::O_DIRECTORY)
            .open(data)
    }

    pub(super) fn child(parent: &File, name: &str, directory: bool) -> io::Result<File> {
        let name = CString::new(name)?;
        let mut flags = libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK;
        if directory {
            flags |= libc::O_DIRECTORY;
        }
        // The parent remains alive and the name is a single NUL-terminated component.
        let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(unsafe { File::from_raw_fd(fd) })
    }

    pub(super) fn names(dir: &File, limit: usize) -> io::Result<Vec<String>> {
        struct Stream(*mut libc::DIR);
        impl Drop for Stream {
            fn drop(&mut self) {
                unsafe {
                    libc::closedir(self.0);
                }
            }
        }
        let scan = dir.try_clone()?;
        let raw = unsafe { libc::fdopendir(scan.as_raw_fd()) };
        if raw.is_null() {
            return Err(io::Error::last_os_error());
        }
        let _ = scan.into_raw_fd(); // fdopendir took ownership on success.
        let stream = Stream(raw);
        let mut names = Vec::new();
        loop {
            #[cfg(target_os = "macos")]
            let errno = unsafe { libc::__error() };
            #[cfg(target_os = "linux")]
            let errno = unsafe { libc::__errno_location() };
            let entry = unsafe {
                *errno = 0;
                libc::readdir(stream.0)
            };
            if entry.is_null() {
                return if unsafe { *errno } == 0 {
                    Ok(names)
                } else {
                    Err(io::Error::last_os_error())
                };
            }
            let name = unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) };
            push_name(&mut names, name.to_str().ok().map(str::to_owned), limit)?;
        }
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{
        mem::{offset_of, size_of},
        os::windows::{
            fs::{MetadataExt, OpenOptionsExt},
            io::{AsRawHandle, FromRawHandle},
        },
    };
    use windows_sys::{
        Wdk::{
            Foundation::OBJECT_ATTRIBUTES,
            Storage::FileSystem::{
                FILE_DIRECTORY_FILE, FILE_NON_DIRECTORY_FILE, FILE_OPEN_REPARSE_POINT,
                FILE_SYNCHRONOUS_IO_NONALERT, NtOpenFile,
            },
        },
        Win32::{
            Foundation::{
                ERROR_NO_MORE_FILES, OBJ_DONT_REPARSE, RtlNtStatusToDosError, UNICODE_STRING,
            },
            Storage::FileSystem::{
                FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_GENERIC_READ,
                FILE_ID_BOTH_DIR_INFO, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
                FileIdBothDirectoryInfo, FileIdBothDirectoryRestartInfo,
                GetFileInformationByHandleEx,
            },
        },
    };

    pub(super) fn root(data: &Path) -> io::Result<File> {
        let dir = File::options()
            .read(true)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
            .open(data)?;
        if !dir.metadata()?.is_dir() {
            return Err(io::ErrorKind::NotADirectory.into());
        }
        Ok(dir)
    }

    pub(super) fn child(parent: &File, name: &str, directory: bool) -> io::Result<File> {
        let wide: Vec<u16> = name.encode_utf16().collect();
        // Every caller supplies a fixed directory name or a bounded ASCII slug plus suffix.
        let len = (wide.len() * 2) as u16;
        let name = UNICODE_STRING {
            Length: len,
            MaximumLength: len,
            Buffer: wide.as_ptr().cast_mut(),
        };
        let attributes = OBJECT_ATTRIBUTES {
            Length: size_of::<OBJECT_ATTRIBUTES>() as u32,
            RootDirectory: parent.as_raw_handle(),
            ObjectName: &name,
            Attributes: OBJ_DONT_REPARSE,
            ..Default::default()
        };
        let mut handle = std::ptr::null_mut();
        let mut status = Default::default();
        let kind = if directory {
            FILE_DIRECTORY_FILE
        } else {
            FILE_NON_DIRECTORY_FILE
        };
        // NtOpenFile opens relative to RootDirectory; it never follows a reparse point.
        let result = unsafe {
            NtOpenFile(
                &mut handle,
                FILE_GENERIC_READ,
                &attributes,
                &mut status,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                kind | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
            )
        };
        if result < 0 {
            return Err(io::Error::from_raw_os_error(
                unsafe { RtlNtStatusToDosError(result) } as i32,
            ));
        }
        let file = unsafe { File::from_raw_handle(handle) };
        if file.metadata()?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(file)
    }

    pub(super) fn names(dir: &File, limit: usize) -> io::Result<Vec<String>> {
        let mut names = Vec::new();
        let mut class = FileIdBothDirectoryRestartInfo;
        let mut words = [0u64; 512]; // Aligned for FILE_ID_BOTH_DIR_INFO.
        let bytes = unsafe {
            std::slice::from_raw_parts_mut(words.as_mut_ptr().cast::<u8>(), size_of::<[u64; 512]>())
        };
        loop {
            let ok = unsafe {
                GetFileInformationByHandleEx(
                    dir.as_raw_handle(),
                    class,
                    bytes.as_mut_ptr().cast(),
                    bytes.len() as u32,
                )
            };
            if ok == 0 {
                let err = io::Error::last_os_error();
                return if err.raw_os_error() == Some(ERROR_NO_MORE_FILES as i32) {
                    Ok(names)
                } else {
                    Err(err)
                };
            }
            class = FileIdBothDirectoryInfo;
            let invalid = || io::Error::from(io::ErrorKind::InvalidData);
            let mut page: &[u8] = bytes;
            loop {
                let field = |pos| {
                    page.get(pos..pos + 4)
                        .and_then(|s| s.try_into().ok())
                        .map(u32::from_le_bytes)
                        .ok_or_else(invalid)
                };
                let next = field(offset_of!(FILE_ID_BOTH_DIR_INFO, NextEntryOffset))? as usize;
                let len = field(offset_of!(FILE_ID_BOTH_DIR_INFO, FileNameLength))? as usize;
                let start = offset_of!(FILE_ID_BOTH_DIR_INFO, FileName);
                let end = if next == 0 {
                    page.len()
                } else {
                    next.min(page.len())
                };
                if !len.is_multiple_of(2) || len > end.saturating_sub(start) || end < start {
                    return Err(invalid());
                }
                let name = page[start..start + len]
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .copied()
                    .map(u16::from_le_bytes)
                    .collect::<Vec<_>>();
                push_name(&mut names, String::from_utf16(&name).ok(), limit)?;
                if next == 0 {
                    break;
                }
                page = page.get(next..).ok_or_else(invalid)?;
            }
        }
    }
}
