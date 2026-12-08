package io.github.ccch1mneyyy.dsh_app.files.saf

import io.github.ccch1mneyyy.dsh_app.runtime.TawcrootLinks
import java.io.File
import java.nio.file.FileSystemException
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Paths
import org.junit.Assert.*
import org.junit.Assume.assumeNoException
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Real SAF operations followed by the Kotlin migrations, using fixed on-disk layouts. */
class SafPoolMigrationTest {
    @get:Rule val temp = TemporaryFolder()
    private val root by lazy { File(temp.root, "runtime/rootfs").apply { mkdirs() }.canonicalFile }
    private val posix = NioSafPosix()
    private val resolver by lazy { SafPathResolver(root, posix) }
    private val ops by lazy { SafFileOps(resolver, SafPermissionStore(clock = { 100L })) }
    private val names = listOf("libcow.so", "libdelete.so", "librename.so", "libstay.so")

    @Before fun requireUnixFilesAndSymlinks() {
        val views = temp.root.toPath().fileSystem.supportedFileAttributeViews()
        assumeTrue("Requires POSIX permissions and Unix file identities", views.containsAll(setOf("posix", "unix")))
        val link = File(temp.root, "symlink-capability").toPath()
        try {
            Files.createSymbolicLink(link, Paths.get("absent"))
        } catch (error: UnsupportedOperationException) {
            assumeNoException("Requires symbolic links", error)
        } catch (error: FileSystemException) {
            assumeNoException("Temporary filesystem cannot create symbolic links", error)
        } finally {
            Files.deleteIfExists(link)
        }
    }

    private fun id(path: String) = SafDocumentId.parse("rootfs:/$path")
    private fun library(name: String) = File(root, "usr/lib/$name")
    private fun libraryId(name: String) = id("usr/lib/$name")
    private fun contents(path: String) = resolver.resolve(id(path)).file.readText()
    private fun regular(file: File, text: String, mode: Int = 0x1ed): File = file.apply {
        parentFile.mkdirs()
        writeText(text)
        posix.chmod(this, mode)
    }
    private fun link(file: File, target: String) {
        file.parentFile.mkdirs()
        Files.createSymbolicLink(file.toPath(), Paths.get(target))
    }
    private fun tawcStore(): File = TawcrootLinks.storeOf(root).apply {
        for (name in listOf("link", "work", "tmp")) File(this, name).mkdirs()
        File(this, "version").writeText("1\n")
        File(this, "lock").writeText("")
    }
    private fun unownedSafTemp() = regular(
        library(".dsh-saf-00000000-0000-0000-0000-000000000001.tmp"), "unowned marker", 0x180,
    )
    private fun safTemps(): Set<String> = Files.walk(root.toPath()).use { paths ->
        paths.filter { it.fileName.toString().startsWith(".dsh-saf-") && it.fileName.toString().endsWith(".tmp") }
            .map { root.toPath().relativize(it).toString() }.toList().toSet()
    }

    @Test fun tawcPoolEditsSurviveConversionWithoutRecreatingOldNames() {
        val store = tawcStore()
        val stored = regular(File(store, "link/431"), "shared-content")
        val storedBefore = posix.lstat(stored)!!
        val count = File(store, "link/431.cnt").apply { writeText("0000000004\n") }
        for (name in names) link(library(name), TawcrootLinks.PREFIX + "431")
        val unowned = unownedSafTemp()
        val tempsBefore = safTemps()

        val written = ops.prepareWrite(libraryId("libcow.so"), SafOpenMode.APPEND)
        assertEquals(library("libcow.so"), written.file)
        assertEquals(SafNodeKind.REGULAR, posix.lstat(written.file)!!.kind)
        assertNull(written.poolLink)
        assertEquals("shared-content", written.file.readText())
        posix.output(written.file, append = true).use { it.write("-edited".toByteArray()) }
        ops.delete(libraryId("libdelete.so"))
        assertEquals(libraryId("libmoved.so"), ops.rename(libraryId("librename.so"), "libmoved.so"))

        assertEquals("shared-content", stored.readText())
        assertEquals(storedBefore, posix.lstat(stored))
        assertEquals("0000000004\n", count.readText())
        assertEquals(setOf("431", "431.cnt"), File(store, "link").list()!!.toSet())
        for (name in listOf("libstay.so", "libmoved.so")) {
            assertEquals(TawcrootLinks.PREFIX + "431", posix.readlink(library(name)))
            assertEquals("shared-content", contents("usr/lib/$name"))
        }
        assertFalse(Files.exists(library("libdelete.so").toPath(), NOFOLLOW_LINKS))
        assertFalse(Files.exists(library("librename.so").toPath(), NOFOLLOW_LINKS))
        assertEquals(tempsBefore, safTemps())

        val result = TawcrootLinks(root, {}, { Long.MAX_VALUE }).run()

        assertEquals(TawcrootLinks.Result.Done(2, true, unseen = false), result)
        for (name in listOf("libstay.so", "libmoved.so")) {
            assertEquals(SafNodeKind.REGULAR, posix.lstat(library(name))!!.kind)
            assertEquals(0x1ed, posix.lstat(library(name))!!.permissionBits)
            assertEquals("shared-content", library(name).readText())
        }
        assertEquals("shared-content-edited", written.file.readText())
        assertFalse(Files.exists(library("libdelete.so").toPath(), NOFOLLOW_LINKS))
        assertFalse(Files.exists(library("librename.so").toPath(), NOFOLLOW_LINKS))
        assertFalse(Files.exists(store.toPath(), NOFOLLOW_LINKS))
        assertFalse(TawcrootLinks.pending(root))
        library("libmoved.so").writeText("independent")
        assertEquals("shared-content", library("libstay.so").readText())
        assertEquals("shared-content-edited", written.file.readText())
        // Neither migration owns pre-existing .dsh-saf files; this is not restart cleanup.
        assertEquals("unowned marker", unowned.readText())
        assertEquals(tempsBefore, safTemps())
    }
}
