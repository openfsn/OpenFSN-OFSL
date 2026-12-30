#pragma once

#ifdef _WIN32
int runTrustedNativeHostProbe(const char* runId);
int runTrustedNativeHostProbeGuest(const char* targetName);
#endif
