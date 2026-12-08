package io.github.ccch1mneyyy.dsh_app.files.saf

import org.junit.Assert.*
import org.junit.Test

class SafDocumentIdTest {
    @Test fun rootsAndNamesRoundTripWithoutUrlDecoding() {
        for (scope in SafScope.values()) {
            val root = SafDocumentId.of(scope)
            assertEquals("${scope.id}:/", root.toString())
            assertEquals(scope.guestRoot, root.guestPath)
            assertTrue(root.isRoot)
            assertNull(root.parent())
            val file = root.child("中文 文件").child(".config%2fbackup")
            assertEquals(file, SafDocumentId.parse(file.toString()))
            assertEquals(root.child("中文 文件"), file.parent())
            assertEquals(".config%2fbackup", file.segments.last())
        }
    }

    @Test fun rejectsAmbiguousScopesAndNonCanonicalPaths() {
        val invalid = listOf(
            "", "/root/workspace/a", "workspace", "workspace:", "WORKSPACE:/a", "other:/a",
            "rootfs://", "rootfs://a", "rootfs:/a/", "rootfs:/a//b", "rootfs:/./a", "rootfs:/a/../b",
            "workspace:/..", "workspace:/a\\b", "workspace:/a\u0000b", "rootfs:/rootfs:/a",
        )
        for (text in invalid) assertThrows(text, IllegalArgumentException::class.java) { SafDocumentId.parse(text) }
    }

    @Test fun childNamesCannotIntroducePathSegments() {
        val root = SafDocumentId.of(SafScope.WORKSPACE)
        for (name in listOf("", ".", "..", "a/b", "a\\b", "a:b", "a\u0000b")) {
            assertThrows(name, IllegalArgumentException::class.java) { root.child(name) }
        }
    }

    @Test fun descendantCheckUsesScopeAndWholeSegments() {
        val parent = SafDocumentId.parse("workspace:/a")
        assertTrue(parent.child("b").isDescendantOf(parent))
        assertTrue(parent.isDescendantOf(SafDocumentId.parse("workspace:/")))
        assertFalse(parent.isDescendantOf(parent))
        assertFalse(SafDocumentId.parse("workspace:/ab/c").isDescendantOf(parent))
        assertFalse(SafDocumentId.parse("rootfs:/a/b").isDescendantOf(parent))
    }
}
