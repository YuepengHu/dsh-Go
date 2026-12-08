package io.github.ccch1mneyyy.dsh_app.files.saf

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Paths
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SafFileOpsTest {
    @get:Rule val temp = TemporaryFolder()
    private val root by lazy { File(temp.root, "rootfs").apply { mkdirs(); File(this, "root/workspace").mkdirs() } }
    private val posix = NioSafPosix()
    private var now = 100L
    private val permissions = SafPermissionStore(clock = { now })
    private val resolver by lazy { SafPathResolver(root, posix) }
    private val ops by lazy { SafFileOps(resolver, permissions) }
    private fun id(path: String) = SafDocumentId.parse("rootfs:/$path")
    private fun workspace(path: String = "") = SafDocumentId.parse("workspace:/$path")
    private fun file(path: String, text: String = "original", mode: Int = 0x1a4): File =
        File(root, path).apply { parentFile.mkdirs(); writeText(text); posix.chmod(this, mode) }
    private fun link(path: String, target: String): File = File(root, path).apply {
        parentFile.mkdirs(); Files.createSymbolicLink(toPath(), Paths.get(target))
    }
    private fun tawc(token: String, text: String = "shared", mode: Int = 0x1ed): File =
        File(root.parentFile, "tawcroot/link/$token").apply { parentFile.mkdirs(); writeText(text); posix.chmod(this, mode) }
    private fun mode(path: String) = posix.lstat(File(root, path))!!.permissionBits

    @Test fun deletingLibSymlinkNeverWalksItsTarget() {
        val library = file("usr/lib/pkg/libc.so.6")
        val alias = link("lib", "usr/lib")
        ops.delete(id("lib"))
        assertNull(posix.lstat(alias))
        assertEquals("original", library.readText())
    }

    @Test fun recursiveDeleteUnlinksNestedAndDanglingLinksOnly() {
        val saved = file("kept/keep.txt")
        file("root/workspace/tree/deep/a")
        link("root/workspace/tree/alias", "/kept")
        link("root/workspace/tree/broken", "absent")
        ops.delete(workspace("tree"))
        assertNull(posix.lstat(File(root, "root/workspace/tree")))
        assertEquals("original", saved.readText())
    }

    @Test fun deleteThenCreateRestoresExecutableAndPrivateModesUntilExpiry() {
        for ((name, wanted) in listOf("tool" to 0x1ed, "secret" to 0x180)) {
            file("root/workspace/$name", mode = wanted)
            ops.delete(workspace(name))
            now += 59_999
            ops.create(workspace(), name, directory = false)
            assertEquals(wanted, mode("root/workspace/$name"))
            ops.delete(workspace(name))
            now += 60_000
            ops.create(workspace(), name, directory = false)
            assertEquals(0x1a4, mode("root/workspace/$name"))
        }
    }

    @Test fun renameIntoDeletedPathRestoresItsModeAndRecordsSourceMode() {
        file("root/workspace/tool", mode = 0x1ed)
        file("root/workspace/new", "replacement", mode = 0x180)
        ops.delete(workspace("tool"))
        assertEquals(workspace("tool"), ops.rename(workspace("new"), "tool"))
        assertEquals("replacement", File(root, "root/workspace/tool").readText())
        assertEquals(0x1ed, mode("root/workspace/tool"))
        ops.create(workspace(), "new", directory = false)
        assertEquals(0x180, mode("root/workspace/new"))
    }

    @Test fun explicitReplacementRemembersDestinationBeforeAtomicRename() {
        file("root/workspace/secret", "old", 0x180)
        file("root/workspace/temp", "new", 0x1a4)
        ops.move(workspace("temp"), workspace(), "secret", replace = true)
        assertEquals("new", File(root, "root/workspace/secret").readText())
        assertEquals(0x180, mode("root/workspace/secret"))
    }

    @Test fun movingIntoSshTightensOrdinaryDescendantsWithoutFollowingAliases() {
        file("root/workspace/key", mode = 0x1b6)
        ops.create(workspace(), ".ssh", directory = true)
        ops.move(workspace("key"), workspace(".ssh"))
        assertEquals(0x1c0, mode("root/workspace/.ssh"))
        assertEquals(0x180, mode("root/workspace/.ssh/key"))
        file("root/workspace/tree/child", mode = 0x1b6)
        val saved = file("root/workspace/saved", mode = 0x1a4)
        link("root/workspace/tree/link", "../saved")
        ops.move(workspace("tree"), workspace(".ssh"))
        assertEquals(0x180, mode("root/workspace/.ssh/tree/child"))
        assertEquals(0x1a4, posix.lstat(saved)!!.permissionBits)
    }

    @Test fun movedLibraryAndWrittenElfGetExecutionButOrdinaryTextDoesNot() {
        file("usr/lib/.keep")
        file("root/workspace/libc.so.6", mode = 0x180)
        ops.move(id("root/workspace/libc.so.6"), id("usr/lib"))
        assertEquals(0x1ed, mode("usr/lib/libc.so.6"))
        val elf = file("usr/bin/new-tool")
        elf.writeBytes(byteArrayOf(0x7f, 0x45, 0x4c, 0x46))
        ops.applyMode(id("usr/bin/new-tool"))
        assertEquals(0x1ed, mode("usr/bin/new-tool"))
        file("usr/bin/script", "#!/bin/sh")
        ops.applyMode(id("usr/bin/script"))
        assertEquals(0x1ed, mode("usr/bin/script"))
        file("root/workspace/readme.txt", "#!/not-a-system-tool")
        ops.applyMode(workspace("readme.txt"))
        assertEquals(0x1a4, mode("root/workspace/readme.txt"))
    }

    @Test fun everyWriteModeDetachesTawcNamesAndLeavesOtherNamesUnchanged() {
        for ((index, openMode) in SafOpenMode.entries.filter { it.writable }.withIndex()) {
            val token = (100 + index).toString()
            val stored = tawc(token)
            link("root/workspace/name-$token", "tawcroot:link:$token")
            link("root/workspace/other-$token", "tawcroot:link:$token")
            val node = ops.prepareWrite(workspace("name-$token"), openMode)
            assertEquals(SafNodeKind.REGULAR, posix.lstat(node.file)!!.kind)
            assertNull(node.poolLink)
            assertEquals(if (openMode.preserve) "shared" else "", node.file.readText())
            assertEquals(0x1ed, node.stat.permissionBits)
            posix.output(node.file, openMode.append).use { it.write("changed".toByteArray()) }
            assertEquals("shared", stored.readText())
            assertEquals("shared", resolver.resolve(workspace("other-$token")).file.readText())
        }
    }

    @Test fun prootIntermediateNamesAndAliasWritesDoNotModifyPool() {
        val stored = file("root/.l2s/.l2s.lib0001.0002", "shared", 0x180)
        link("root/.l2s/.l2s.lib0001", stored.absolutePath)
        link("root/workspace/a", File(root, "root/.l2s/.l2s.lib0001").absolutePath)
        link("root/workspace/alias", "a")
        val written = ops.prepareWrite(workspace("alias"), SafOpenMode.READ_WRITE)
        assertEquals(File(root, "root/workspace/a"), written.file)
        assertEquals(0x180, written.stat.permissionBits)
        written.file.writeText("changed")
        assertEquals("shared", stored.readText())
        assertEquals(SafNodeKind.SYMLINK, posix.lstat(File(root, "root/workspace/alias"))!!.kind)
    }

    @Test fun hardLinkedDirectorySymlinkDoesNotBecomeAFileWhenWritingAChild() {
        file("root/workspace/dir/child")
        val stored = File(root.parentFile, "tawcroot/link/500").apply { parentFile.mkdirs() }
        Files.createSymbolicLink(stored.toPath(), Paths.get("dir"))
        val alias = link("root/workspace/alias", "tawcroot:link:500")
        val node = ops.prepareWrite(workspace("alias/child"), SafOpenMode.READ_WRITE)
        assertEquals(File(root, "root/workspace/dir/child"), node.file)
        assertEquals(SafNodeKind.SYMLINK, posix.lstat(alias)!!.kind)
    }

    @Test fun deletionRecordsObjectPermissionsRatherThanSymlinkPermissions() {
        val stored = tawc("901", mode = 0x180)
        link("root/workspace/name", "tawcroot:link:901")
        ops.delete(workspace("name"))
        ops.create(workspace(), "name", directory = false)
        assertEquals(0x180, mode("root/workspace/name"))
        assertEquals("shared", stored.readText())
        link("root/workspace/broken", "missing")
        ops.delete(workspace("broken"))
        ops.create(workspace(), "broken", directory = false)
        assertEquals(0x1a4, mode("root/workspace/broken"))
    }

    @Test fun danglingLinkCanBeReplacedWithoutCreatingItsMissingTarget() {
        link("root/workspace/broken", "missing")
        ops.create(workspace(), "broken", directory = false)
        assertEquals(SafNodeKind.REGULAR, posix.lstat(File(root, "root/workspace/broken"))!!.kind)
        assertNull(posix.lstat(File(root, "root/workspace/missing")))
    }

    @Test fun partialCopyFailureKeepsTheOriginalNameAndCleansStaging() {
        val stored = tawc("77")
        val alias = link("root/workspace/name", "tawcroot:link:77")
        val failing = object : SafPosix by posix {
            override fun input(file: File) = if (file == stored) throw IOException("ENOSPC fixture") else posix.input(file)
        }
        val failingOps = SafFileOps(SafPathResolver(root, failing))
        try { failingOps.prepareWrite(workspace("name"), SafOpenMode.READ_WRITE); fail() } catch (_: IOException) { }
        assertEquals(SafNodeKind.SYMLINK, posix.lstat(alias)!!.kind)
        assertEquals("shared", stored.readText())
        assertEquals(listOf("name"), posix.list(alias.parentFile))
    }

    @Test fun copyDirectoryIntoItsAliasAndCrossScopeMovesAreRejected() {
        file("root/workspace/tree/child")
        link("root/workspace/alias", "tree")
        try { ops.copy(workspace("tree"), workspace("alias")); fail() } catch (_: IllegalArgumentException) { }
        try { ops.move(workspace("tree"), id("root/workspace")); fail() } catch (_: IllegalArgumentException) { }
        assertEquals("original", File(root, "root/workspace/tree/child").readText())
    }

    @Test fun copyingARealTreeCreatesIndependentRegularFiles() {
        file("root/workspace/from/deep/file", "copy me", 0x180)
        File(root, "root/workspace/to").mkdir()
        val copied = ops.copy(workspace("from"), workspace("to"))
        assertEquals(workspace("to/from"), copied)
        assertEquals("copy me", File(root, "root/workspace/to/from/deep/file").readText())
        assertEquals(0x180, mode("root/workspace/to/from/deep/file"))
    }

    @Test fun movingDirectoryIntoSystemLibraryAppliesRulesToItsFiles() {
        file("root/workspace/package/tool", "#!/bin/sh", 0x180)
        file("root/workspace/package/lib.so.1", "library", 0x1a4)
        File(root, "usr/lib").mkdirs()
        ops.move(id("root/workspace/package"), id("usr/lib"))
        assertEquals(0x1ed, mode("usr/lib/package/tool"))
        assertEquals(0x1ed, mode("usr/lib/package/lib.so.1"))
    }
}
