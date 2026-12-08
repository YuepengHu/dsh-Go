package io.github.ccch1mneyyy.dsh_app.files.saf

class RootMaintenanceActiveException : IllegalStateException("Ubuntu root maintenance mode is active")

class SafShareSaveException(cause: Throwable? = null) :
    IllegalStateException("could not save document sharing; retry the change", cause)

/** One process-wide admission gate shared by the runtime and document callbacks. */
class SafShareState(workspace: Boolean = false, rootMaintenance: Boolean = false) {
    private val access = Any()
    @Volatile var workspaceEnabled: Boolean = workspace
        private set
    @Volatile var rootMaintenanceEnabled: Boolean = rootMaintenance
        private set
    @Volatile private var workspaceGeneration = 0L
    @Volatile private var rootGeneration = 0L
    @Volatile private var rootVerified = false
    @Volatile private var rootChanging = false

    val runtimeBlocked: Boolean get() = rootMaintenanceEnabled || rootChanging
    val rootMaintenanceReady: Boolean get() = rootMaintenanceEnabled && rootVerified && !rootChanging

    fun requireRuntimeAvailable() {
        if (runtimeBlocked) throw RootMaintenanceActiveException()
    }

    // Called on the runtime worker, with begin serialized against admission by its monitor.
    // Neither method takes access: document callbacks may read the runtime under that monitor.
    fun beginRootChange() { rootChanging = true }
    fun endRootChange() { rootChanging = false }

    fun generation(scope: String): Long = when (scope) {
        "workspace" -> workspaceGeneration
        "rootfs" -> rootGeneration
        else -> throw IllegalArgumentException("unknown document scope")
    }

    fun <T> withAccess(
        scope: String,
        rootSafe: () -> Boolean,
        expectedGeneration: Long? = null,
        action: () -> T,
    ): T = synchronized(access) {
        val enabled = when (scope) {
            "workspace" -> workspaceEnabled
            "rootfs" -> rootMaintenanceReady && rootSafe()
            else -> throw IllegalArgumentException("unknown document scope")
        }
        if (!enabled || expectedGeneration != null && expectedGeneration != generation(scope)) {
            throw SecurityException("document sharing is closed")
        }
        action()
    }

    fun setWorkspace(
        enabled: Boolean,
        persist: (Boolean) -> Boolean,
        prepare: () -> Unit,
        revoke: () -> Unit,
        changed: () -> Unit,
    ) = synchronized(access) {
        if (enabled) prepare()
        update("workspace", enabled, persist, revoke, changed)
    }

    fun setRootMaintenance(
        enabled: Boolean,
        checkStopped: () -> Unit,
        persist: (Boolean) -> Boolean,
        revoke: () -> Unit,
        changed: () -> Unit,
        onEnabled: () -> Unit = {},
    ) {
        if (enabled) checkStopped()
        synchronized(access) { update("rootfs", enabled, persist, revoke, changed) }
        // Only discard pending starts after a successful commit, without holding access.
        // The caller keeps its root-change admission barrier until this callback returns.
        if (enabled) onEnabled()
    }

    fun confirmRootStopped() = synchronized(access) {
        if (rootMaintenanceEnabled) rootVerified = true
    }

    private fun update(
        scope: String,
        enabled: Boolean,
        persist: (Boolean) -> Boolean,
        revoke: () -> Unit,
        changed: () -> Unit,
    ) {
        try {
            if (!persist(enabled)) throw SafShareSaveException()
        } catch (error: Exception) {
            // commit() updates the preference cache even when disk persistence fails.
            // Retire live grants and descriptors, then remove that failed cached enable.
            publish(scope, false)
            runCatching { persist(false) }
            runCatching { revoke() }
            changed()
            throw if (error is SafShareSaveException) error else SafShareSaveException(error)
        }
        publish(scope, enabled)
        try {
            if (!enabled) revoke()
        } finally {
            changed()
        }
    }

    private fun publish(scope: String, enabled: Boolean) {
        if (scope == "workspace") {
            workspaceEnabled = enabled
            if (!enabled) workspaceGeneration++
        } else {
            rootMaintenanceEnabled = enabled
            rootVerified = enabled
            if (!enabled) rootGeneration++
        }
    }
}
