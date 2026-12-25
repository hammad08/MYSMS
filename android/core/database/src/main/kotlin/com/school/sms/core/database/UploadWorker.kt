package com.school.sms.core.database

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

/** Uploads what waits once there is internet. Android keeps the job over a restart of the app and of the phone. */
class UploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    @EntryPoint
    @InstallIn(SingletonComponent::class)
    interface Dependencies {
        fun uploads(): Uploads
    }

    override suspend fun doWork(): Result = when (uploads(applicationContext).upload()) {
        UploadOutcome.OFFLINE -> Result.retry()
        UploadOutcome.DONE, UploadOutcome.SIGNED_OUT -> Result.success() // signing in asks for the upload again
    }

    internal companion object {
        fun uploads(context: Context) = EntryPointAccessors.fromApplication(context, Dependencies::class.java).uploads()
    }
}

internal class WorkManagerUploads(private val context: Context) : UploadScheduler {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    // Replacing a job is safe because an upload may be repeated, and it ends a long wait after failed tries.
    override fun schedule() = enqueue(ExistingWorkPolicy.REPLACE)

    /** The job is there in case Android closes the app before this is done. */
    override fun soon() {
        enqueue(ExistingWorkPolicy.KEEP)
        scope.launch { UploadWorker.uploads(context).upload(readBack = false) }
    }

    private fun enqueue(policy: ExistingWorkPolicy) {
        val request = OneTimeWorkRequestBuilder<UploadWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork("attendance-upload", policy, request)
    }
}
