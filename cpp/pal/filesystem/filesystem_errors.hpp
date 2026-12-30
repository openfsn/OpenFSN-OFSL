// @aiep ofsl-filesystem-public-error-contract-plan#feature/provider
#pragma once
#include "../../c_api/ofsn_filesystem_io.h"

namespace ofsl::pal::filesystem {
enum class ErrorOperation { Open, Read, Write, Close, Stat, Fstat };
enum class ErrorCondition { NotFound, ParentNotDirectory, IsDirectory, AccessDenied, OperationNotPermitted, BadDescriptor, InvalidArgument, NoSpace, ReadOnlyFilesystem, TooManyOpenFiles, FileTableFull, OutOfMemory, Busy, Io, NameTooLong, Unsupported, TooManyLinks, FileTooLarge, AlreadyExists, Interrupted, Unclassified };

// 数值只来自正式生成宏；每次调用直接携带操作和原因，不保留共享错误状态。
inline ofsn_status_t filesystemError(ErrorOperation operation, ErrorCondition condition) noexcept {
  switch (operation) {
    case ErrorOperation::Open:
      switch (condition) {
        case ErrorCondition::NotFound: return OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND;
        case ErrorCondition::ParentNotDirectory: return OFSN_FILESYSTEM_IO_ERR_OPEN_PARENT_NOT_DIRECTORY;
        case ErrorCondition::IsDirectory: return OFSN_FILESYSTEM_IO_ERR_OPEN_IS_DIRECTORY;
        case ErrorCondition::AccessDenied: return OFSN_FILESYSTEM_IO_ERR_OPEN_ACCESS_DENIED;
        case ErrorCondition::OperationNotPermitted: return OFSN_FILESYSTEM_IO_ERR_OPEN_OPERATION_NOT_PERMITTED;
        case ErrorCondition::BadDescriptor: return OFSN_FILESYSTEM_IO_ERR_OPEN_BAD_DESCRIPTOR;
        case ErrorCondition::InvalidArgument: return OFSN_FILESYSTEM_IO_ERR_OPEN_INVALID_ARGUMENT;
        case ErrorCondition::NoSpace: return OFSN_FILESYSTEM_IO_ERR_OPEN_NO_SPACE;
        case ErrorCondition::ReadOnlyFilesystem: return OFSN_FILESYSTEM_IO_ERR_OPEN_READ_ONLY_FILESYSTEM;
        case ErrorCondition::TooManyOpenFiles: return OFSN_FILESYSTEM_IO_ERR_OPEN_TOO_MANY_OPEN_FILES;
        case ErrorCondition::FileTableFull: return OFSN_FILESYSTEM_IO_ERR_OPEN_FILE_TABLE_FULL;
        case ErrorCondition::OutOfMemory: return OFSN_FILESYSTEM_IO_ERR_OPEN_OUT_OF_MEMORY;
        case ErrorCondition::Busy: return OFSN_FILESYSTEM_IO_ERR_OPEN_BUSY;
        case ErrorCondition::Io: return OFSN_FILESYSTEM_IO_ERR_OPEN_IO;
        case ErrorCondition::NameTooLong: return OFSN_FILESYSTEM_IO_ERR_OPEN_NAME_TOO_LONG;
        case ErrorCondition::Unsupported: return OFSN_FILESYSTEM_IO_ERR_OPEN_UNSUPPORTED;
        case ErrorCondition::TooManyLinks: return OFSN_FILESYSTEM_IO_ERR_OPEN_TOO_MANY_LINKS;
        case ErrorCondition::FileTooLarge: return OFSN_FILESYSTEM_IO_ERR_OPEN_FILE_TOO_LARGE;
        case ErrorCondition::AlreadyExists: return OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS;
        case ErrorCondition::Interrupted: return OFSN_FILESYSTEM_IO_ERR_OPEN_INTERRUPTED;
        default: return OFSN_FILESYSTEM_IO_ERR_OPEN_UNCLASSIFIED;
      }
    case ErrorOperation::Read:
      switch (condition) {
        case ErrorCondition::IsDirectory: return OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY;
        case ErrorCondition::AccessDenied: return OFSN_FILESYSTEM_IO_ERR_READ_ACCESS_DENIED;
        case ErrorCondition::OperationNotPermitted: return OFSN_FILESYSTEM_IO_ERR_READ_OPERATION_NOT_PERMITTED;
        case ErrorCondition::BadDescriptor: return OFSN_FILESYSTEM_IO_ERR_READ_BAD_DESCRIPTOR;
        case ErrorCondition::InvalidArgument: return OFSN_FILESYSTEM_IO_ERR_READ_INVALID_ARGUMENT;
        case ErrorCondition::OutOfMemory: return OFSN_FILESYSTEM_IO_ERR_READ_OUT_OF_MEMORY;
        case ErrorCondition::Busy: return OFSN_FILESYSTEM_IO_ERR_READ_BUSY;
        case ErrorCondition::Io: return OFSN_FILESYSTEM_IO_ERR_READ_IO;
        case ErrorCondition::Unsupported: return OFSN_FILESYSTEM_IO_ERR_READ_UNSUPPORTED;
        case ErrorCondition::FileTooLarge: return OFSN_FILESYSTEM_IO_ERR_READ_FILE_TOO_LARGE;
        case ErrorCondition::Interrupted: return OFSN_FILESYSTEM_IO_ERR_READ_INTERRUPTED;
        default: return OFSN_FILESYSTEM_IO_ERR_READ_UNCLASSIFIED;
      }
    case ErrorOperation::Write:
      switch (condition) {
        case ErrorCondition::IsDirectory: return OFSN_FILESYSTEM_IO_ERR_WRITE_IS_DIRECTORY;
        case ErrorCondition::AccessDenied: return OFSN_FILESYSTEM_IO_ERR_WRITE_ACCESS_DENIED;
        case ErrorCondition::OperationNotPermitted: return OFSN_FILESYSTEM_IO_ERR_WRITE_OPERATION_NOT_PERMITTED;
        case ErrorCondition::BadDescriptor: return OFSN_FILESYSTEM_IO_ERR_WRITE_BAD_DESCRIPTOR;
        case ErrorCondition::InvalidArgument: return OFSN_FILESYSTEM_IO_ERR_WRITE_INVALID_ARGUMENT;
        case ErrorCondition::NoSpace: return OFSN_FILESYSTEM_IO_ERR_WRITE_NO_SPACE;
        case ErrorCondition::ReadOnlyFilesystem: return OFSN_FILESYSTEM_IO_ERR_WRITE_READ_ONLY_FILESYSTEM;
        case ErrorCondition::OutOfMemory: return OFSN_FILESYSTEM_IO_ERR_WRITE_OUT_OF_MEMORY;
        case ErrorCondition::Busy: return OFSN_FILESYSTEM_IO_ERR_WRITE_BUSY;
        case ErrorCondition::Io: return OFSN_FILESYSTEM_IO_ERR_WRITE_IO;
        case ErrorCondition::Unsupported: return OFSN_FILESYSTEM_IO_ERR_WRITE_UNSUPPORTED;
        case ErrorCondition::FileTooLarge: return OFSN_FILESYSTEM_IO_ERR_WRITE_FILE_TOO_LARGE;
        case ErrorCondition::Interrupted: return OFSN_FILESYSTEM_IO_ERR_WRITE_INTERRUPTED;
        default: return OFSN_FILESYSTEM_IO_ERR_WRITE_UNCLASSIFIED;
      }
    case ErrorOperation::Close:
      switch (condition) {
        case ErrorCondition::BadDescriptor: return OFSN_FILESYSTEM_IO_ERR_CLOSE_BAD_DESCRIPTOR;
        case ErrorCondition::Io: return OFSN_FILESYSTEM_IO_ERR_CLOSE_IO;
        case ErrorCondition::Interrupted: return OFSN_FILESYSTEM_IO_ERR_CLOSE_INTERRUPTED;
        default: return OFSN_FILESYSTEM_IO_ERR_CLOSE_UNCLASSIFIED;
      }
    case ErrorOperation::Stat:
      switch (condition) {
        case ErrorCondition::NotFound: return OFSN_FILESYSTEM_IO_ERR_STAT_NOT_FOUND;
        case ErrorCondition::ParentNotDirectory: return OFSN_FILESYSTEM_IO_ERR_STAT_PARENT_NOT_DIRECTORY;
        case ErrorCondition::AccessDenied: return OFSN_FILESYSTEM_IO_ERR_STAT_ACCESS_DENIED;
        case ErrorCondition::OperationNotPermitted: return OFSN_FILESYSTEM_IO_ERR_STAT_OPERATION_NOT_PERMITTED;
        case ErrorCondition::BadDescriptor: return OFSN_FILESYSTEM_IO_ERR_STAT_BAD_DESCRIPTOR;
        case ErrorCondition::InvalidArgument: return OFSN_FILESYSTEM_IO_ERR_STAT_INVALID_ARGUMENT;
        case ErrorCondition::OutOfMemory: return OFSN_FILESYSTEM_IO_ERR_STAT_OUT_OF_MEMORY;
        case ErrorCondition::Busy: return OFSN_FILESYSTEM_IO_ERR_STAT_BUSY;
        case ErrorCondition::Io: return OFSN_FILESYSTEM_IO_ERR_STAT_IO;
        case ErrorCondition::NameTooLong: return OFSN_FILESYSTEM_IO_ERR_STAT_NAME_TOO_LONG;
        case ErrorCondition::Unsupported: return OFSN_FILESYSTEM_IO_ERR_STAT_UNSUPPORTED;
        case ErrorCondition::TooManyLinks: return OFSN_FILESYSTEM_IO_ERR_STAT_TOO_MANY_LINKS;
        case ErrorCondition::Interrupted: return OFSN_FILESYSTEM_IO_ERR_STAT_INTERRUPTED;
        default: return OFSN_FILESYSTEM_IO_ERR_STAT_UNCLASSIFIED;
      }
    case ErrorOperation::Fstat:
      switch (condition) {
        case ErrorCondition::AccessDenied: return OFSN_FILESYSTEM_IO_ERR_FSTAT_ACCESS_DENIED;
        case ErrorCondition::OperationNotPermitted: return OFSN_FILESYSTEM_IO_ERR_FSTAT_OPERATION_NOT_PERMITTED;
        case ErrorCondition::BadDescriptor: return OFSN_FILESYSTEM_IO_ERR_FSTAT_BAD_DESCRIPTOR;
        case ErrorCondition::InvalidArgument: return OFSN_FILESYSTEM_IO_ERR_FSTAT_INVALID_ARGUMENT;
        case ErrorCondition::OutOfMemory: return OFSN_FILESYSTEM_IO_ERR_FSTAT_OUT_OF_MEMORY;
        case ErrorCondition::Busy: return OFSN_FILESYSTEM_IO_ERR_FSTAT_BUSY;
        case ErrorCondition::Io: return OFSN_FILESYSTEM_IO_ERR_FSTAT_IO;
        case ErrorCondition::Unsupported: return OFSN_FILESYSTEM_IO_ERR_FSTAT_UNSUPPORTED;
        case ErrorCondition::Interrupted: return OFSN_FILESYSTEM_IO_ERR_FSTAT_INTERRUPTED;
        default: return OFSN_FILESYSTEM_IO_ERR_FSTAT_UNCLASSIFIED;
      }
  }
  return OFSN_ERR_INTERNAL;
}
}
