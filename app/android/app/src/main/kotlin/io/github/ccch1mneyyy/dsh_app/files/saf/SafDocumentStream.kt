package io.github.ccch1mneyyy.dsh_app.files.saf

import java.io.Closeable

/** Each backend I/O is admitted again; reopening a share never revives an old descriptor. */
class SafDocumentStream(
    private val state: SafShareState,
    private val scope: SafScope,
    private val generation: Long,
    private val rootSafe: () -> Boolean,
    private val authorize: () -> Unit,
    private val rootUnchanged: () -> Boolean,
    private val handle: SafFileHandle,
    private val mode: SafOpenMode,
    private val guestPath: String,
) : Closeable {
    private var closed = false

    private fun <T> access(action: () -> T): T = state.withAccess(scope.id, rootSafe, generation) {
        check(!closed) { "Document is closed" }
        if (!rootUnchanged()) throw SecurityException("The runtime root has changed")
        authorize()
        action()
    }

    @Synchronized fun size(): Long = access { handle.stat().size }

    @Synchronized fun read(offset: Long, size: Int, data: ByteArray): Int = access {
        require(mode == SafOpenMode.READ || mode == SafOpenMode.READ_WRITE || mode == SafOpenMode.READ_WRITE_TRUNCATE) {
            "Document was not opened for reading"
        }
        checkRange(offset, size, data)
        handle.readFullyAt(offset, data, size)
    }

    @Synchronized fun write(offset: Long, size: Int, data: ByteArray): Int = access {
        require(mode.writable) { "Document was not opened for writing" }
        checkRange(offset, size, data)
        val count = if (mode.append) handle.append(data, size) else handle.writeAt(offset, data, size)
        val writtenPrefix = if (!mode.append && offset == 0L && count > 0) data.copyOf(minOf(count, 4)) else byteArrayOf()
        applyMode(writtenPrefix)
        count
    }

    @Synchronized fun flush() = access { handle.flush() }

    private fun applyMode(writtenPrefix: ByteArray = byteArrayOf()) {
        val stat = handle.stat()
        val current = stat.permissionBits
        val prefix = if (SafPermissionPolicy.needsContent(guestPath)) {
            handle.prefix(4).let { bytes ->
                if (bytes.isNotEmpty()) bytes else writtenPrefix.copyOf(minOf(writtenPrefix.size, stat.size.coerceAtMost(4).toInt()))
            }
        } else byteArrayOf()
        val next = SafPermissionPolicy.mode(guestPath, false, current, prefix)
        if (next != current) handle.chmod(next)
    }

    @Synchronized override fun close() {
        if (closed) return
        try {
            try { access { if (mode.writable) applyMode() } } catch (_: SecurityException) {
                // Every write repairs its mode before releasing the gate; release may arrive late.
            }
        } finally {
            closed = true
            handle.close()
        }
    }

    private fun checkRange(offset: Long, size: Int, data: ByteArray) {
        require(offset >= 0 && size in 0..data.size && offset <= Long.MAX_VALUE - size) { "Invalid document I/O range" }
    }
}
