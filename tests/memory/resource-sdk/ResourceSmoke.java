package org.openfsn.ofsl.memory;

// Java fixture 只验证生成 SDK 的资源所有权边界。

import java.math.BigInteger;
import java.util.Arrays;

public final class ResourceSmoke {
    public static void main(String[] args) {
        Memory owner = Memory.create();
        Memory foreignOwner = Memory.create();
        Memory.Buffer buffer = owner.bufferCreateCopy(new byte[] {1, 2, 3}, BigInteger.valueOf(4));
        if (!Arrays.equals(owner.bufferRead(buffer, BigInteger.ZERO, BigInteger.valueOf(3)), new byte[] {1, 2, 3})) throw new AssertionError();
        owner.bufferAppend(buffer, new byte[] {4});
        boolean failed = false;
        try { foreignOwner.bufferGetSize(buffer); } catch (RuntimeException expected) { failed = true; }
        if (!failed) throw new AssertionError("wrong owner must fail");
        failed = false;
        try { owner.bufferAppend(buffer, new byte[] {5}); } catch (RuntimeException expected) { failed = true; }
        if (!failed) throw new AssertionError("max_size must fail");
        if (!Arrays.equals(owner.bufferRead(buffer, BigInteger.ZERO, BigInteger.valueOf(4)), new byte[] {1, 2, 3, 4})) throw new AssertionError();
        buffer.close();
        buffer.close();
        Memory.Buffer ownerCleanup = owner.bufferCreateCopy(new byte[] {7}, BigInteger.ONE);
        owner.destroy();
        ownerCleanup.close();
        foreignOwner.destroy();
        System.out.println("[memory-resource] java=passed");
    }
}
