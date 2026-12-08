package io.github.ccch1mneyyy.dsh_app.files.saf

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.provider.DocumentsContract

object SafDocumentsUi {
    fun open(context: Context, activity: Activity?, scope: String): Boolean {
        val authority = SafSharePrefs.authority(context)
        fun launch(intent: Intent): Boolean = runCatching {
            if (activity != null) activity.startActivity(intent)
            else context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }.isSuccess
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(
            DocumentsContract.buildRootUri(authority, scope), DocumentsContract.Root.MIME_TYPE_ITEM,
        )
        val candidates = runCatching {
            context.packageManager.queryIntentActivities(view, PackageManager.MATCH_DEFAULT_ONLY)
        }.getOrDefault(emptyList())
        val system = ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP
        for (candidate in candidates) {
            val info = candidate.activityInfo
            if (!info.exported || info.applicationInfo.flags and system == 0) continue
            if (launch(Intent(view).setComponent(ComponentName(info.packageName, info.name)))) return true
        }
        return launch(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).putExtra(
            DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUri(authority, "$scope:/"),
        ))
    }
}
