package io.github.ccch1mneyyy.dsh_app.files.saf

import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test

class SafDocumentRevocationsTest {
    @Test fun directInvalidationRevokesImmediately() {
        val revoked = mutableListOf<String>()
        val grants = SafDocumentRevocations { revoked += it }
        grants.invalidate("old")
        assertEquals(listOf("old"), revoked)
    }

    @Test fun frameworkCanTransferTheOldGrantBeforeItIsRevoked() {
        val events = mutableListOf<String>()
        val grants = SafDocumentRevocations { events += "revoke:$it" }
        val result = grants.call {
            events += "move"
            grants.invalidate("old")
            assertEquals(listOf("move"), events)
            events += "grant:new"
            "new"
        }
        assertEquals("new", result)
        assertEquals(listOf("move", "grant:new", "revoke:old"), events)
    }

    @Test fun failedMoveDoesNotInventAnInvalidationButLaterFrameworkFailureRetiresCompletedMove() {
        val revoked = mutableListOf<String>()
        val grants = SafDocumentRevocations { revoked += it }
        assertThrows(IOException::class.java) { grants.call { throw IOException("move failed") } }
        assertTrue(revoked.isEmpty())
        val failure = SecurityException("grant transfer failed")
        assertSame(failure, assertThrows(SecurityException::class.java) {
            grants.call {
                grants.invalidate("moved")
                throw failure
            }
        })
        assertEquals(listOf("moved"), revoked)
    }

    @Test fun nestedCallsRetireOnlyTheirOwnIdsAndRestoreTheOuterCall() {
        val revoked = mutableListOf<String>()
        val grants = SafDocumentRevocations { revoked += it }
        grants.call {
            grants.invalidate("outer")
            grants.call {
                grants.invalidate("inner")
                grants.invalidate("inner")
            }
            assertEquals(listOf("inner"), revoked)
            assertThrows(IOException::class.java) {
                grants.call {
                    grants.invalidate("failed-inner")
                    throw IOException("after move")
                }
            }
            grants.invalidate("outer-later")
            assertEquals(listOf("inner", "failed-inner"), revoked)
        }
        assertEquals(listOf("inner", "failed-inner", "outer", "outer-later"), revoked)
        grants.invalidate("direct")
        assertEquals("direct", revoked.last())
    }

    @Test fun revocationMayReenterWithoutLosingTheOuterCall() {
        val revoked = mutableListOf<String>()
        lateinit var grants: SafDocumentRevocations
        grants = SafDocumentRevocations { id ->
            revoked += id
            if (id == "inner") grants.call { grants.invalidate("reentrant") }
        }
        grants.call {
            grants.invalidate("outer")
            grants.call { grants.invalidate("inner") }
            grants.invalidate("outer-later")
        }
        assertEquals(listOf("inner", "reentrant", "outer", "outer-later"), revoked)
    }

    @Test fun overlappingBinderThreadsHaveIndependentPendingRevocations() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val revoked = java.util.Collections.synchronizedList(mutableListOf<String>())
        val grants = SafDocumentRevocations { revoked += it }
        val executor = Executors.newSingleThreadExecutor()
        try {
            val first = executor.submit {
                grants.call {
                    grants.invalidate("first")
                    entered.countDown()
                    check(release.await(5, TimeUnit.SECONDS))
                }
            }
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            grants.call { grants.invalidate("second") }
            assertEquals(listOf("second"), revoked.toList())
            release.countDown()
            first.get(5, TimeUnit.SECONDS)
            assertEquals(listOf("second", "first"), revoked.toList())
        } finally {
            release.countDown()
            executor.shutdownNow()
        }
    }

    @Test fun revocationFailuresDoNotSkipOtherIdsOrHideTheOriginalFailure() {
        val revoked = mutableListOf<String>()
        val revokeFailure = IOException("revocation failed")
        val grants = SafDocumentRevocations {
            revoked += it
            if (it == "first") throw revokeFailure
        }
        val operationFailure = IOException("framework failed")
        assertSame(operationFailure, assertThrows(IOException::class.java) {
            grants.call {
                grants.invalidate("first")
                grants.invalidate("second")
                throw operationFailure
            }
        })
        assertEquals(listOf("first", "second"), revoked)
        assertEquals(listOf(revokeFailure), operationFailure.suppressed.toList())
        assertSame(revokeFailure, assertThrows(IOException::class.java) {
            grants.call { grants.invalidate("first") }
        })
    }
}
