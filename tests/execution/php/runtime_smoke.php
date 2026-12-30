<?php
declare(strict_types=1);

use OpenFSN\OFSL\Execution\Execution;
use OpenFSN\OFSL\Execution\UInt64;
use OpenFSN\OFSL\Execution\WorkResult;

[$script, $sdkDir, $nativeLib] = $argv;
require $sdkDir . '/OFSLError.php';
require $sdkDir . '/ExecutionTypes.php';
require $sdkDir . '/Execution.php';
$ffi = FFI::cdef(file_get_contents($sdkDir . '/execution.ffi.h'), $nativeLib);
$sdk = new Execution($ffi);
$callback = $sdk->callbackRegister(function (int $kind, UInt64 $scalar, string $bytes): WorkResult {
    $result = new WorkResult();
    $result->kind = $kind + 1;
    $result->scalarPayload = new UInt64((string) (((int) $scalar->decimal) + 2));
    $result->bytesPayload = strrev($bytes);
    return $result;
});
$token = $sdk->cancellationTokenCreate();
$executor = $sdk->executorCreate(new UInt64('2'), 0);
$task = $sdk->taskSubmit($executor, $callback, $token, 7, new UInt64('40'), "\x01\x02\x03");
if (!$sdk->executorRunOne($executor)) throw new RuntimeException('runOne');
$future = $sdk->taskGetFuture($task);
$result = $sdk->futureTakeResult($future);
if ($result->kind !== 8 || $result->scalarPayload->decimal !== '42' || $result->bytesPayload !== "\x03\x02\x01") {
    throw new RuntimeException('result');
}
$failed = false;
try { $sdk->executorCreate(new UInt64('1'), 1); } catch (Throwable $error) { $failed = $error->getCode() === -5; }
if (!$failed || $sdk->capabilityQuery(12)->supported) throw new RuntimeException('host capability');
$threadFailed = false;
try { $sdk->threadCreate($callback, 1, new UInt64('1'), ''); } catch (Throwable $error) { $threadFailed = $error->getCode() === -5; }
if (!$threadFailed) throw new RuntimeException('host thread capability');
$future->close();
$task->close();
$sdk->executorShutdown($executor);
$executor->close();
$token->close();
$callback->close();
$sdk->destroy();
echo "PHP_CALLBACK checks=12 failures=0\n";
