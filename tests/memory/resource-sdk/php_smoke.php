<?php
declare(strict_types=1);
// PHP fixture 通过生成 FFI 门面验证 Buffer 生命周期。

use OpenFSN\OFSL\Memory\Memory;
use OpenFSN\OFSL\Memory\UInt64;

$sdkDir = $argv[1];
$nativeLib = $argv[2];
require $sdkDir . '/OFSLError.php';
require $sdkDir . '/MemoryTypes.php';
require $sdkDir . '/Memory.php';
$ffi = FFI::cdef(file_get_contents($sdkDir . '/memory.ffi.h'), $nativeLib);
$owner = new Memory($ffi);
$foreignOwner = new Memory($ffi);
$buffer = $owner->bufferCreateCopy("\x01\x02\x03", new UInt64('4'));
assert($owner->bufferRead($buffer, new UInt64('0'), new UInt64('3')) === "\x01\x02\x03");
$owner->bufferAppend($buffer, "\x04");
$failed = false;
try { $foreignOwner->bufferGetSize($buffer); } catch (Throwable) { $failed = true; }
assert($failed);
$failed = false;
try { $owner->bufferAppend($buffer, "\x05"); } catch (Throwable) { $failed = true; }
assert($failed);
assert($owner->bufferRead($buffer, new UInt64('0'), new UInt64('4')) === "\x01\x02\x03\x04");
$buffer->close();
$buffer->close();
$ownerCleanup = $owner->bufferCreateCopy("\x07", new UInt64('1'));
$owner->destroy();
$ownerCleanup->close();
$foreignOwner->destroy();
echo "[memory-resource] php=passed\n";
