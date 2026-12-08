package io.github.ccch1mneyyy.dsh_app.files.saf

/** Modes recently removed from canonical guest paths, shared by both document scopes. */
class SafPermissionStore(
    private val ttlMs: Long = 60_000,
    private val capacity: Int = 2048,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    private data class Saved(val mode: Int, val at: Long)
    private val entries = LinkedHashMap<String, Saved>()
    private var lastTime: Long? = null

    init {
        require(ttlMs > 0)
        require(capacity > 0)
    }

    @Synchronized fun remember(guestPath: String, mode: Int) {
        val now = clean()
        entries.remove(guestPath)
        entries[guestPath] = Saved(mode and 0xfff, now)
        while (entries.size > capacity) entries.remove(entries.keys.first())
    }

    @Synchronized fun mode(guestPath: String): Int? {
        clean()
        return entries[guestPath]?.mode
    }

    @Synchronized fun forget(guestPath: String) {
        entries.remove(guestPath)
    }

    @Synchronized fun size(): Int {
        clean()
        return entries.size
    }

    private fun clean(): Long {
        val now = clock()
        if (lastTime?.let { now < it } == true) entries.clear()
        lastTime = now
        val iterator = entries.entries.iterator()
        while (iterator.hasNext()) {
            val saved = iterator.next().value
            if (now - saved.at < ttlMs) break
            iterator.remove()
        }
        return now
    }
}
