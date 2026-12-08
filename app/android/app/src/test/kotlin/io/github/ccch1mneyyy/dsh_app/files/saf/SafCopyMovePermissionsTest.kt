package io.github.ccch1mneyyy.dsh_app.files.saf

import java.io.File
import java.nio.file.AccessDeniedException
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Fixed paths and owner permissions; these tests do not model Android descriptor races. */
class SafCopyMovePermissionsTest {
    @get:Rule val temp = TemporaryFolder()
    private val root by lazy {
        File(temp.root, "rootfs").apply { File(this, "root/workspace").mkdirs() }
    }
    private val posix = NioSafPosix()
    private var now = 100L
    private val permissions = SafPermissionStore(clock = { now })
    private val resolver by lazy { SafPathResolver(root, posix) }
    private val ops by lazy { SafFileOps(resolver, permissions) }
    private fun workspace(path: String = "") = SafDocumentId.parse("workspace:/$path")
    private fun at(path: String) = File(root, "root/workspace/$path")
    private fun directory(path: String, mode: Int = 0x1ed): File = at(path).apply {
        mkdirs()
        posix.chmod(this, mode)
    }
    private fun file(path: String, text: String = "payload", mode: Int = 0x1a4): File = at(path).apply {
        parentFile.mkdirs()
        writeText(text)
        posix.chmod(this, mode)
    }
    private fun mode(path: String) = posix.lstat(at(path))!!.permissionBits

    private fun withFixture(action: () -> Unit) {
        try { action() } finally { restoreOwnerAccess(root) }
    }

    /** Unlock each parent before traversing it, including a failed operation's partial tree. */
    private fun restoreOwnerAccess(file: File) {
        val stat = posix.lstat(file) ?: return
        when (stat.kind) {
            SafNodeKind.DIRECTORY -> {
                posix.chmod(file, stat.permissionBits or 0x1c0)
                for (name in posix.list(file)) restoreOwnerAccess(File(file, name))
            }
            SafNodeKind.REGULAR -> posix.chmod(file, stat.permissionBits or 0x180)
            else -> Unit
        }
    }

    /** Privileged environments must not turn a real EACCES measurement into a false pass. */
    private fun requireOwnerPermissionEnforcement() {
        val probe = directory("permission-probe", 0x140) // 0500
        val denied = try {
            posix.createFile(File(probe, "must-be-denied"), 0x180)
            false
        } catch (_: AccessDeniedException) {
            true
        } finally {
            posix.chmod(probe, 0x1c0)
        }
        assumeTrue("Owner write permissions are bypassed; EACCES measurement is not applicable", denied)
    }

    @Test fun creatingDirectoryDoesNotInheritDeletedRegularFileMode() = withFixture {
        file("slot", mode = 0x180) // 0600 regular file
        ops.delete(workspace("slot"))
        ops.create(workspace(), "slot", directory = true)
        assertEquals(SafNodeKind.DIRECTORY, posix.lstat(at("slot"))!!.kind)
        assertEquals("A file mode must not remove a new directory's search permission", 0x1ed, mode("slot"))
    }

    @Test fun copyingDirectoryDoesNotInheritDeletedRegularFileMode() = withFixture {
        directory("source")
        file("slot", mode = 0x180)
        ops.delete(workspace("slot"))
        ops.copy(workspace("source"), workspace(), "slot")
        assertEquals("The cache entry belongs to a regular file, not this directory", 0x1ed, mode("slot"))
        assertTrue(at("source").isDirectory)
    }

    @Test fun movingDirectoryDoesNotInheritDeletedRegularFileMode() = withFixture {
        directory("source")
        file("slot", mode = 0x180)
        ops.delete(workspace("slot"))
        ops.move(workspace("source"), workspace(), "slot")
        assertEquals("The moved directory keeps its directory mode", 0x1ed, mode("slot"))
        assertFalse(at("source").exists())
    }

    @Test fun copyingIntoRememberedReadOnlyDirectoryFillsTreeBeforeRestoringFinalMode() = withFixture {
        requireOwnerPermissionEnforcement()
        file("source/deep/child", "complete")
        directory("slot", 0x140) // 0500 directory, so the type matches.
        ops.delete(workspace("slot"))
        ops.copy(workspace("source"), workspace(), "slot")
        assertEquals("complete", at("slot/deep/child").readText())
        assertEquals("Restore the remembered read-only directory after its children exist", 0x140, mode("slot"))
        assertEquals("complete", at("source/deep/child").readText())
    }
}
