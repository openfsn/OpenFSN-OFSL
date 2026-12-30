package org.openfsn.ofsl.execution;

import java.math.BigInteger;
import java.util.Arrays;

public final class ExecutionRuntimeSmoke {
    public static void main(String[] args) {
        try (Execution sdk = Execution.create()) {
            final Execution.Callback callback = sdk.callbackRegister((kind, scalar, bytes) ->
                    new Execution.WorkResult(kind + 1, scalar.add(BigInteger.TWO),
                            new byte[] {bytes[2], bytes[1], bytes[0]}));
            final Execution.CancellationToken token = sdk.cancellationTokenCreate();
            final Execution.Executor executor = sdk.executorCreate(BigInteger.TWO, 0);
            final Execution.Task task = sdk.taskSubmit(executor, callback, token, 7,
                    BigInteger.valueOf(40), new byte[] {1, 2, 3});
            if (!sdk.executorRunOne(executor)) throw new AssertionError("runOne");
            final Execution.Future future = sdk.taskGetFuture(task);
            final Execution.WorkResult result = sdk.futureTakeResult(future);
            if (result.kind != 8 || !result.scalarPayload.equals(BigInteger.valueOf(42))
                    || !Arrays.equals(result.bytesPayload, new byte[] {3, 2, 1})) throw new AssertionError("result");
            future.close();
            task.close();
            sdk.executorShutdown(executor);
            executor.close();
            token.close();
            callback.close();
        }
        System.out.println("JAVA_CALLBACK checks=9 failures=0");
    }
}
