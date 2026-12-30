// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-filesystem-private-acl
// Windows PAL 私有 ACL 与扩展元信息辅助（拆分保持单文件 <= 40 KB）。
#pragma once

#if defined(_WIN32)

namespace ofsl::pal::filesystem::win_detail {
namespace {

struct PrivateAclLocalGuard final {
  HLOCAL value = nullptr;
  ~PrivateAclLocalGuard() {
    if (value) LocalFree(value);
  }
  PrivateAclLocalGuard() = default;
  explicit PrivateAclLocalGuard(HLOCAL raw) : value(raw) {}
  PrivateAclLocalGuard(const PrivateAclLocalGuard&) = delete;
  PrivateAclLocalGuard& operator=(const PrivateAclLocalGuard&) = delete;
};

struct PrivateSecurityDescriptor final {
  std::vector<uint8_t> userTokenBuf;
  std::vector<uint8_t> systemSid;
  std::vector<uint8_t> adminSid;
  SECURITY_DESCRIPTOR sd{};
  PACL dacl = nullptr;

  ~PrivateSecurityDescriptor() {
    if (dacl) LocalFree(dacl);
  }
  PrivateSecurityDescriptor() = default;
  PrivateSecurityDescriptor(const PrivateSecurityDescriptor&) = delete;
  PrivateSecurityDescriptor& operator=(const PrivateSecurityDescriptor&) = delete;

  PSID userSid() const noexcept {
    if (userTokenBuf.size() < sizeof(TOKEN_USER)) return nullptr;
    return reinterpret_cast<const TOKEN_USER*>(userTokenBuf.data())->User.Sid;
  }
};

bool queryCurrentUserSid(std::vector<uint8_t>* userBuf) noexcept {
  HANDLE rawToken = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &rawToken)) return false;
  Handle tokenGuard(rawToken);
  DWORD size = 0;
  (void)GetTokenInformation(tokenGuard.value, TokenUser, nullptr, 0, &size);
  if (size == 0) return false;
  try {
    userBuf->assign(size, 0);
    return GetTokenInformation(tokenGuard.value, TokenUser, userBuf->data(), size, &size) != FALSE;
  } catch (...) {
    return false;
  }
}

bool queryCurrentUserAndWellKnownSids(std::vector<uint8_t>* userBuf,
    std::vector<uint8_t>* systemSid, std::vector<uint8_t>* adminSid) noexcept {
  if (!queryCurrentUserSid(userBuf)) return false;
  try {
    DWORD sysSize = SECURITY_MAX_SID_SIZE;
    systemSid->assign(sysSize, 0);
    if (!CreateWellKnownSid(WinLocalSystemSid, nullptr, systemSid->data(), &sysSize)) return false;
    systemSid->resize(sysSize);

    DWORD admSize = SECURITY_MAX_SID_SIZE;
    adminSid->assign(admSize, 0);
    if (!CreateWellKnownSid(WinBuiltinAdministratorsSid, nullptr, adminSid->data(), &admSize)) return false;
    adminSid->resize(admSize);
    return true;
  } catch (...) {
    return false;
  }
}

ofsn_status_t buildProtectedUserOnlySd(PrivateSecurityDescriptor* out) noexcept {
  if (!out) return OFSN_ERR_NULL_PTR;
  if (!queryCurrentUserSid(&out->userTokenBuf)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  PSID userSid = out->userSid();
  if (!userSid) return OFSN_ERR_PERMISSION_DENIED;
  if (!InitializeSecurityDescriptor(&out->sd, SECURITY_DESCRIPTOR_REVISION)) {
    return failure(GetLastError(), ErrorOperation::Open);
  }
  if (!SetSecurityDescriptorOwner(&out->sd, userSid, FALSE)) {
    return failure(GetLastError(), ErrorOperation::Open);
  }

  EXPLICIT_ACCESSW entry{};
  entry.grfAccessPermissions = FILE_ALL_ACCESS;
  entry.grfAccessMode = GRANT_ACCESS;
  entry.grfInheritance = SUB_CONTAINERS_AND_OBJECTS_INHERIT;
  entry.Trustee.pMultipleTrustee = nullptr;
  entry.Trustee.MultipleTrusteeOperation = NO_MULTIPLE_TRUSTEE;
  entry.Trustee.TrusteeForm = TRUSTEE_IS_SID;
  entry.Trustee.TrusteeType = TRUSTEE_IS_USER;
  entry.Trustee.ptstrName = reinterpret_cast<LPWSTR>(userSid);

  const DWORD aclStatus = SetEntriesInAclW(1, &entry, nullptr, &out->dacl);
  if (aclStatus != ERROR_SUCCESS || !out->dacl) {
    return failure(aclStatus, ErrorOperation::Open);
  }
  if (!SetSecurityDescriptorDacl(&out->sd, TRUE, out->dacl, FALSE)) {
    return failure(GetLastError(), ErrorOperation::Open);
  }
  // 阻断父目录 ACL 自动继承，确保临时目录仅授予当前进程用户 SID 完全控制权限。
  if (!SetSecurityDescriptorControl(&out->sd, SE_DACL_PROTECTED, SE_DACL_PROTECTED)) {
    return failure(GetLastError(), ErrorOperation::Open);
  }
  return OFSN_OK;
}

ofsn_status_t buildProtectedPrivateSd(PrivateSecurityDescriptor* out) noexcept {
  if (!out) return OFSN_ERR_NULL_PTR;
  if (!queryCurrentUserAndWellKnownSids(&out->userTokenBuf, &out->systemSid, &out->adminSid)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  PSID userSid = out->userSid();
  if (!userSid) return OFSN_ERR_PERMISSION_DENIED;
  if (!InitializeSecurityDescriptor(&out->sd, SECURITY_DESCRIPTOR_REVISION)) {
    return failure(GetLastError(), ErrorOperation::Open);
  }
  if (!SetSecurityDescriptorOwner(&out->sd, userSid, FALSE)) {
    return failure(GetLastError(), ErrorOperation::Open);
  }

  EXPLICIT_ACCESSW entries[3]{};
  auto fillEntry = [](EXPLICIT_ACCESSW& ea, PSID sid, TRUSTEE_TYPE trusteeType) {
    ea.grfAccessPermissions = FILE_ALL_ACCESS;
    ea.grfAccessMode = GRANT_ACCESS;
    ea.grfInheritance = NO_INHERITANCE;
    ea.Trustee.pMultipleTrustee = nullptr;
    ea.Trustee.MultipleTrusteeOperation = NO_MULTIPLE_TRUSTEE;
    ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
    ea.Trustee.TrusteeType = trusteeType;
    ea.Trustee.ptstrName = reinterpret_cast<LPWSTR>(sid);
  };
  fillEntry(entries[0], userSid, TRUSTEE_IS_USER);
  fillEntry(entries[1], out->systemSid.data(), TRUSTEE_IS_WELL_KNOWN_GROUP);
  fillEntry(entries[2], out->adminSid.data(), TRUSTEE_IS_ALIAS);

  const DWORD aclStatus = SetEntriesInAclW(3, entries, nullptr, &out->dacl);
  if (aclStatus != ERROR_SUCCESS || !out->dacl) {
    return failure(aclStatus, ErrorOperation::Open);
  }
  if (!SetSecurityDescriptorDacl(&out->sd, TRUE, out->dacl, FALSE)) {
    return failure(GetLastError(), ErrorOperation::Open);
  }
  // 阻断父目录 ACL 自动继承，确保私有对象自诞生时刻起即处于受保护状态。
  if (!SetSecurityDescriptorControl(&out->sd, SE_DACL_PROTECTED, SE_DACL_PROTECTED)) {
    return failure(GetLastError(), ErrorOperation::Open);
  }
  return OFSN_OK;
}

ofsn_status_t openAnchoredLeafWithSd(HANDLE parent, std::wstring_view leaf,
    ACCESS_MASK access, ULONG shareAccess, ULONG createDisposition, ULONG createOptions,
    PSECURITY_DESCRIPTOR securityDescriptor, Handle* out, bool* missing = nullptr,
    ErrorOperation operation = ErrorOperation::Open) noexcept {
  if (!nativeCreate()) return OFSN_ERR_NOT_SUPPORTED;
  if (leaf.empty() || leaf.size() > 32767U) return OFSN_ERR_INVALID_ARG;
  UNICODE_STRING name{};
  name.Buffer = const_cast<wchar_t*>(leaf.data());
  name.Length = static_cast<USHORT>(leaf.size() * sizeof(wchar_t));
  name.MaximumLength = name.Length;
  OBJECT_ATTRIBUTES attributes{};
  attributes.Length = sizeof(attributes);
  attributes.RootDirectory = parent;
  attributes.ObjectName = &name;
  attributes.Attributes = OBJ_CASE_INSENSITIVE;
  attributes.SecurityDescriptor = securityDescriptor;
  IO_STATUS_BLOCK io{};
  HANDLE value = INVALID_HANDLE_VALUE;
  constexpr ULONG kOpenReparse = 0x00200000u;
  constexpr ULONG kSynchronous = 0x00000020u;
  const auto status = nativeCreate()(&value, access, &attributes, &io, nullptr,
      FILE_ATTRIBUTE_NORMAL, shareAccess, createDisposition,
      kOpenReparse | kSynchronous | createOptions, nullptr, 0);
  if (status < 0) {
    const auto code = static_cast<ULONG>(status);
    if (missing) *missing = (code == 0xc0000034u || code == 0xc000003au);
    return nativeFailure(status, operation);
  }
  *out = Handle(value);
  return OFSN_OK;
}

ofsn_status_t advancedIdentity(HANDLE handle, bool directory, BY_HANDLE_FILE_INFORMATION* info,
    bool allowDirectory = false, bool allowHardlinks = false) noexcept {
  if (!GetFileInformationByHandle(handle, info)) return failure(GetLastError(), ErrorOperation::Fstat);
  const bool actualDirectory = (info->dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
  if ((info->dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (!allowHardlinks && !actualDirectory && info->nNumberOfLinks != 1) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (actualDirectory != directory && !(actualDirectory && allowDirectory)) {
    return filesystemError(ErrorOperation::Fstat,
        actualDirectory ? ErrorCondition::IsDirectory : ErrorCondition::ParentNotDirectory);
  }
  return OFSN_OK;
}

ofsn_status_t verifyHandlePrivateAcl(HANDLE handle, bool allowDirectory,
    bool requireProtectedControl = false) noexcept {
  BY_HANDLE_FILE_INFORMATION info{};
  const auto idStatus = advancedIdentity(handle, false, &info, allowDirectory, false);
  if (idStatus != OFSN_OK) return idStatus;

  PSID owner = nullptr;
  PACL dacl = nullptr;
  PSECURITY_DESCRIPTOR sd = nullptr;
  const DWORD secErr = GetSecurityInfo(handle, SE_FILE_OBJECT,
      OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
      &owner, nullptr, &dacl, nullptr, &sd);
  if (secErr != ERROR_SUCCESS || !sd) return OFSN_ERR_PERMISSION_DENIED;
  PrivateAclLocalGuard guard(sd);

  if (requireProtectedControl) {
    SECURITY_DESCRIPTOR_CONTROL ctrl = 0;
    DWORD revision = 0;
    if (!GetSecurityDescriptorControl(sd, &ctrl, &revision) || (ctrl & SE_DACL_PROTECTED) == 0) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
  }

  std::vector<uint8_t> userBuf, systemSid, adminSid;
  if (!queryCurrentUserAndWellKnownSids(&userBuf, &systemSid, &adminSid)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  PSID user = reinterpret_cast<const TOKEN_USER*>(userBuf.data())->User.Sid;
  if (!owner || !EqualSid(owner, user)) return OFSN_ERR_PERMISSION_DENIED;
  // NULL DACL 等价于所有主体完全访问，必须拒绝。
  if (!dacl) return OFSN_ERR_PERMISSION_DENIED;

  for (WORD i = 0; i < dacl->AceCount; ++i) {
    void* raw = nullptr;
    if (!GetAce(dacl, i, &raw) || !raw) return OFSN_ERR_PERMISSION_DENIED;
    const auto* header = static_cast<const ACE_HEADER*>(raw);
    if (header->AceType == ACCESS_DENIED_ACE_TYPE) continue;
    if (header->AceType != ACCESS_ALLOWED_ACE_TYPE) return OFSN_ERR_PERMISSION_DENIED;
    const auto* ace = static_cast<const ACCESS_ALLOWED_ACE*>(raw);
    if (ace->Mask == 0) continue;
    PSID sid = const_cast<DWORD*>(&ace->SidStart);
    if (!EqualSid(sid, user) && !EqualSid(sid, systemSid.data()) && !EqualSid(sid, adminSid.data())) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
  }
  return OFSN_OK;
}

int64_t largeIntFileTimeToUnixMs(LARGE_INTEGER ticks) noexcept {
  constexpr int64_t kEpochDiffMs = 11644473600000LL;
  return (ticks.QuadPart / 10000LL) - kEpochDiffMs;
}

ofsn_status_t fillExtendedMetadata(HANDLE handle, bool symlinkOverride, ExtendedMetadata* out) noexcept {
  if (!out) return OFSN_ERR_NULL_PTR;
  BY_HANDLE_FILE_INFORMATION info{};
  if (!GetFileInformationByHandle(handle, &info)) {
    return failure(GetLastError(), ErrorOperation::Fstat);
  }
  FILE_BASIC_INFO basic{};
  if (!GetFileInformationByHandleEx(handle, FileBasicInfo, &basic, sizeof(basic))) {
    return failure(GetLastError(), ErrorOperation::Fstat);
  }
  const bool isReparse = (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
  const bool isDir = !symlinkOverride && !isReparse && ((info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0);
  const bool isSymlink = symlinkOverride || isReparse;
  const bool readOnly = (info.dwFileAttributes & FILE_ATTRIBUTE_READONLY) != 0;

  ExtendedMetadata meta{};
  meta.dev = static_cast<uint64_t>(info.dwVolumeSerialNumber);
  meta.ino = (static_cast<uint64_t>(info.nFileIndexHigh) << 32U) | info.nFileIndexLow;
  meta.nlink = static_cast<uint64_t>(info.nNumberOfLinks);
  meta.uid = 0;
  meta.gid = 0;
  if (isSymlink) {
    meta.mode = 0120777U;
  } else if (isDir) {
    meta.mode = 0040000U | (readOnly ? 0555U : 0755U);
  } else {
    meta.mode = 0100000U | (readOnly ? 0444U : 0644U);
  }
  meta.size = (isDir || isSymlink)
      ? 0ULL
      : ((static_cast<uint64_t>(info.nFileSizeHigh) << 32U) | info.nFileSizeLow);
  meta.isDirectory = isDir;
  meta.isSymlink = isSymlink;
  meta.atimeMs = largeIntFileTimeToUnixMs(basic.LastAccessTime);
  meta.mtimeMs = largeIntFileTimeToUnixMs(basic.LastWriteTime);
  meta.ctimeMs = largeIntFileTimeToUnixMs(basic.ChangeTime);
  meta.birthtimeMs = meta.ctimeMs;
  *out = meta;
  return OFSN_OK;
}

}  // namespace
}  // namespace ofsl::pal::filesystem::win_detail

#endif
