package io.github.ccch1mneyyy.dsh_app.files.saf

import java.io.File
import java.io.FileNotFoundException
import java.nio.file.FileAlreadyExistsException
import java.util.UUID

/** Filesystem operations use resolved parents and never recurse through a link. */
class SafFileOps(
    val resolver: SafPathResolver,
    val permissions: SafPermissionStore = SafPermissionStore(),
) {
    private val posix get() = resolver.posix

    fun delete(id: SafDocumentId) {
        val entry = resolver.requireMutableEntry(id)
        deleteEntry(id, entry)
    }

    private fun deleteEntry(id: SafDocumentId, entry: SafEntry) {
        val stat = entry.stat ?: throw FileNotFoundException(id.toString())
        if (stat.kind == SafNodeKind.DIRECTORY) {
            for (name in posix.list(entry.file)) {
                val child = id.child(name)
                deleteEntry(child, resolver.requireMutableEntry(child))
            }
            remember(entry)
            posix.rmdir(entry.file)
        } else {
            remember(entry)
            posix.unlink(entry.file)
        }
    }

    fun create(parent: SafDocumentId, name: String, directory: Boolean): SafDocumentId {
        val id = parent.child(name)
        val parentNode = resolver.resolve(parent)
        require(parentNode.stat.kind == SafNodeKind.DIRECTORY) { "Parent is not a directory" }
        val entry = resolver.entry(id, allowMissing = true)
        require(!resolver.isProtected(id)) { "Protected document" }
        if (entry.stat != null) {
            if (directory || entry.stat.kind != SafNodeKind.SYMLINK || !dangling(id)) {
                throw FileAlreadyExistsException(id.toString())
            }
            replaceLink(entry, null, preserve = false)
        } else {
            val path = guestPath(entry.file)
            val mode = SafPermissionPolicy.mode(path, directory, permissions.mode(path))
            if (directory) posix.mkdir(entry.file, mode) else posix.createFile(entry.file, mode)
        }
        return id
    }

    /** Materialize only the guest name; the shared object is always opened read-only. */
    fun prepareWrite(id: SafDocumentId, mode: SafOpenMode): SafResolved {
        require(mode.writable) { "Read mode does not prepare a write" }
        val entry = resolver.entry(id)
        val node = try { resolver.resolve(id) } catch (error: FileNotFoundException) {
            if (entry.stat?.kind != SafNodeKind.SYMLINK) throw error
            resolver.requireMutableEntry(id)
            replaceLink(entry, null, preserve = false)
            return resolver.resolve(id)
        }
        require(node.stat.kind == SafNodeKind.REGULAR) { "Document is not a regular file" }
        if (node.poolLink != null) {
            val link = node.poolLink.file
            val stat = posix.lstat(link) ?: throw FileNotFoundException(id.toString())
            if (stat.kind != SafNodeKind.SYMLINK) throw FileNotFoundException("Document changed")
            replaceLink(SafEntry(id, link, stat), node, mode.preserve)
            return resolver.resolve(id)
        }
        return node
    }

    fun rename(id: SafDocumentId, name: String): SafDocumentId {
        val parent = id.parent() ?: throw SecurityException("Cannot rename a document root")
        return move(id, parent, name)
    }

    fun move(id: SafDocumentId, targetParent: SafDocumentId, name: String = id.segments.last(), replace: Boolean = false): SafDocumentId {
        require(id.scope == targetParent.scope) { "Cannot move between document scopes" }
        val source = resolver.requireMutableEntry(id)
        val destinationId = targetParent.child(name)
        if (id == destinationId) return id
        val parent = resolver.resolve(targetParent)
        require(parent.stat.kind == SafNodeKind.DIRECTORY) { "Target is not a directory" }
        val destination = resolver.entry(destinationId, allowMissing = true)
        require(!resolver.isProtected(destinationId)) { "Protected document" }
        checkDestination(source, destination, parent.file, replace)
        if (destination.stat != null) remember(destination)
        remember(source)
        posix.rename(source.file, destination.file, replace)
        applyMode(destinationId)
        return destinationId
    }

    fun copy(id: SafDocumentId, targetParent: SafDocumentId, name: String = id.segments.last()): SafDocumentId {
        require(id.scope == targetParent.scope) { "Cannot copy between document scopes" }
        val source = resolver.entry(id)
        val destinationId = targetParent.child(name)
        val parent = resolver.resolve(targetParent)
        require(parent.stat.kind == SafNodeKind.DIRECTORY) { "Target is not a directory" }
        val destination = resolver.entry(destinationId, allowMissing = true)
        require(!resolver.isProtected(destinationId)) { "Protected document" }
        checkDestination(source, destination, parent.file)
        copyEntry(id, destinationId)
        return destinationId
    }

    private fun checkDestination(source: SafEntry, destination: SafEntry, parent: File, replace: Boolean = false) {
        if (destination.stat != null && (!replace || destination.stat.kind == SafNodeKind.DIRECTORY ||
            source.stat?.kind == SafNodeKind.DIRECTORY)) throw FileAlreadyExistsException(destination.id.toString())
        if (source.stat?.kind == SafNodeKind.DIRECTORY && parent.toPath().startsWith(source.file.toPath())) {
            throw IllegalArgumentException("Cannot place a directory inside itself")
        }
    }

    private fun copyEntry(sourceId: SafDocumentId, destinationId: SafDocumentId) {
        val source = resolver.entry(sourceId)
        val stat = source.stat ?: throw FileNotFoundException(sourceId.toString())
        if (stat.kind == SafNodeKind.DIRECTORY) {
            create(destinationId.parent()!!, destinationId.segments.last(), directory = true)
            try {
                for (name in posix.list(source.file)) {
                    val child = sourceId.child(name)
                    if (resolver.isHidden(child)) throw SecurityException("Protected child document")
                    copyEntry(child, destinationId.child(name))
                }
                applyMode(destinationId)
            } catch (error: Exception) {
                runCatching { delete(destinationId) }.exceptionOrNull()?.let(error::addSuppressed)
                throw error
            }
        } else {
            val node = resolver.resolve(sourceId)
            require(node.stat.kind == SafNodeKind.REGULAR) { "Only regular files and real directories can be copied" }
            val destination = resolver.entry(destinationId, allowMissing = true)
            val path = guestPath(destination.file)
            val mode = SafPermissionPolicy.mode(path, false, permissions.mode(path) ?: node.stat.permissionBits)
            val temp = temporary(destination.file.parentFile)
            try {
                posix.createFile(temp, SafPermissionPolicy.SSH_FILE)
                posix.input(node.file).use { input -> posix.output(temp).use { output -> input.copyTo(output) } }
                posix.chmod(temp, SafPermissionPolicy.mode(path, false, mode, prefix(temp, path)))
                posix.rename(temp, destination.file)
            } finally { removeTemporary(temp) }
        }
    }

    /** Applies only to a newly published ordinary node, never a symlink target. */
    fun applyMode(id: SafDocumentId) {
        val entry = resolver.entry(id)
        val stat = entry.stat ?: throw FileNotFoundException(id.toString())
        if (stat.kind != SafNodeKind.REGULAR && stat.kind != SafNodeKind.DIRECTORY) return
        val path = guestPath(entry.file)
        val mode = SafPermissionPolicy.mode(path, stat.kind == SafNodeKind.DIRECTORY,
            permissions.mode(path) ?: stat.permissionBits, if (stat.kind == SafNodeKind.REGULAR) prefix(entry.file, path) else byteArrayOf())
        if (mode != stat.permissionBits) posix.chmod(entry.file, mode)
        if (stat.kind == SafNodeKind.DIRECTORY && SafPermissionPolicy.appliesToChildren(path)) {
            for (name in posix.list(entry.file)) applyMode(id.child(name))
        }
    }

    private fun replaceLink(entry: SafEntry, source: SafResolved?, preserve: Boolean) {
        val path = guestPath(entry.file)
        val mode = source?.stat?.permissionBits ?: permissions.mode(path)
        val temp = temporary(entry.file.parentFile)
        try {
            posix.createFile(temp, SafPermissionPolicy.SSH_FILE)
            if (preserve && source != null) {
                posix.input(source.file).use { input -> posix.output(temp).use { output -> input.copyTo(output) } }
            }
            posix.chmod(temp, SafPermissionPolicy.mode(path, false, mode, prefix(temp, path)))
            val current = posix.lstat(entry.file)
            if (current == null || entry.stat?.sameNode(current) != true) throw FileNotFoundException("Document changed")
            posix.rename(temp, entry.file, replace = true)
        } finally { removeTemporary(temp) }
    }

    private fun remember(entry: SafEntry) {
        val stat = entry.stat ?: return
        val mode = when (stat.kind) {
            SafNodeKind.REGULAR, SafNodeKind.DIRECTORY -> stat.permissionBits
            SafNodeKind.SYMLINK -> try {
                resolver.resolve(entry.id).takeIf { it.stat.kind == SafNodeKind.REGULAR }?.stat?.permissionBits
            } catch (_: FileNotFoundException) { null } catch (_: SecurityException) { null } catch (_: IllegalArgumentException) { null }
            else -> null
        }
        if (mode != null) permissions.remember(guestPath(entry.file), mode)
    }

    private fun dangling(id: SafDocumentId): Boolean = try {
        resolver.resolve(id)
        false
    } catch (_: FileNotFoundException) { true }

    private fun prefix(file: File, guestPath: String): ByteArray {
        if (!SafPermissionPolicy.needsContent(guestPath)) return byteArrayOf()
        return posix.input(file).use { input ->
        val bytes = ByteArray(4)
        var count = 0
        while (count < bytes.size) {
            val read = input.read(bytes, count, bytes.size - count)
            if (read < 0) break
            count += read
        }
        bytes.copyOf(count)
        }
    }

    private fun guestPath(file: File): String {
        val root = resolver.rootfs.toPath().toAbsolutePath().normalize()
        val path = file.toPath().toAbsolutePath().normalize()
        if (!path.startsWith(root)) throw SecurityException("Outside document root")
        return "/" + root.relativize(path).joinToString("/")
    }

    private fun temporary(parent: File): File = File(parent, ".dsh-saf-${UUID.randomUUID()}.tmp")

    private fun removeTemporary(file: File) {
        if (posix.lstat(file) != null) posix.unlink(file)
    }
}
