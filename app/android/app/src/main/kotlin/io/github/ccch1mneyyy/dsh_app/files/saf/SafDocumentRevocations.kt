package io.github.ccch1mneyyy.dsh_app.files.saf

/** Defers invalid IDs until the framework has transferred a call's exact URI grants. */
class SafDocumentRevocations(private val revoke: (String) -> Unit) {
    private val pending = ThreadLocal<MutableSet<String>>()

    fun invalidate(id: String) {
        val current = pending.get()
        if (current == null) revoke(id) else current += id
    }

    fun <T> call(action: () -> T): T {
        val previous = pending.get()
        val current = linkedSetOf<String>()
        pending.set(current)
        var actionFailure: Throwable? = null
        try {
            return action()
        } catch (error: Throwable) {
            actionFailure = error
            throw error
        } finally {
            if (previous == null) pending.remove() else pending.set(previous)
            var failure: Exception? = null
            for (id in current) {
                try { revoke(id) }
                catch (error: Exception) {
                    if (failure == null) failure = error else failure.addSuppressed(error)
                }
            }
            if (failure != null) {
                if (actionFailure == null) throw failure
                actionFailure.addSuppressed(failure)
            }
        }
    }
}
