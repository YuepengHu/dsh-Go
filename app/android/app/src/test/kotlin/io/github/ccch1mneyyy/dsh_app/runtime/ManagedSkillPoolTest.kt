package io.github.ccch1mneyyy.dsh_app.runtime

import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption
import org.junit.Assert.*
import org.junit.Test

class ManagedSkillPoolTest {
    private val managed = "---\n# dsh-go:managed\nname: dsh-go-ui\n---\nManaged instructions.\n"

    private fun request(root: File, text: String) = ManagedSkillRequest.parse(
        mapOf(
            "requestId" to "pool-update",
            "expectedRoot" to root.path,
            "expectedToken" to "fixture-only",
            "expectedGeneration" to 1,
            "name" to "dsh-go-ui",
            "files" to mapOf("SKILL.md" to text),
        ),
    )!!

    @Test fun l2sManagedSkillSkipsIdenticalBytesAndOnlyReplacesTheUpdatedName() {
        val base = Files.createTempDirectory("managed-skill-pool-").toFile()
        val root = File(base, "rootfs")
        try {
            assertTrue(File(root, "root/.dsh").mkdirs())
            assertEquals("installed", ManagedSkillInstaller.install(root, request(root, managed)) { true }.result)
            val skill = File(root, "root/.dsh/skills/dsh-go-ui/SKILL.md")
            val original = skill.readBytes()
            assertArrayEquals(managed.toByteArray(), original)
            val backup = File(root, "root/skill-backup.md")
            val pool = File(root, "root/.l2s").apply { assertTrue(mkdirs()) }
            val intermediate = File(pool, ".l2s.SKILL.md0001")
            val backing = File(pool, ".l2s.SKILL.md0001.0002")
            Files.move(skill.toPath(), backing.toPath())
            val intermediateTarget = intermediate.toPath().toAbsolutePath()
            val backingTarget = backing.toPath().toAbsolutePath()
            Files.createSymbolicLink(intermediate.toPath(), backingTarget)
            Files.createSymbolicLink(skill.toPath(), intermediateTarget)
            Files.createSymbolicLink(backup.toPath(), intermediateTarget)
            assertTrue(Files.isRegularFile(backing.toPath(), LinkOption.NOFOLLOW_LINKS))
            assertEquals(intermediateTarget, Files.readSymbolicLink(skill.toPath()))
            assertArrayEquals(original, skill.readBytes())
            assertTrue(backing.setLastModified(1_234_567_000L))
            val modified = backing.lastModified()
            val poolEntries = setOf(intermediate.name, backing.name)
            fun assertPoolUnchanged() {
                assertEquals(intermediateTarget, Files.readSymbolicLink(backup.toPath()))
                assertEquals(backingTarget, Files.readSymbolicLink(intermediate.toPath()))
                assertArrayEquals(original, backup.readBytes())
                assertArrayEquals(original, backing.readBytes())
                assertEquals(modified, backing.lastModified())
                assertEquals(poolEntries, pool.list()!!.toSet())
                assertFalse(root.walkTopDown().any { it.name.endsWith(".dsh-go-tmp") })
            }
            assertPoolUnchanged()

            assertEquals("unchanged", ManagedSkillInstaller.install(root, request(root, managed)) { true }.result)
            assertEquals(intermediateTarget, Files.readSymbolicLink(skill.toPath()))
            assertArrayEquals(original, skill.readBytes())
            assertPoolUnchanged()

            val updated = "${managed}Updated instructions.\n"
            assertEquals("updated", ManagedSkillInstaller.install(root, request(root, updated)) { true }.result)
            assertEquals(updated, skill.readText())
            assertTrue(Files.isRegularFile(skill.toPath(), LinkOption.NOFOLLOW_LINKS))
            assertPoolUnchanged()
        } finally {
            base.deleteRecursively()
        }
    }
}
