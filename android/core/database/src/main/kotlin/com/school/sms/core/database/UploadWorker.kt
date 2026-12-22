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
import java.util.concurrent.TimeUnit

/** Uploads waiting attendance once there is internet. Android keeps the job over a restart of the app and of the phone. */
class UploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    @EntryPoint
    @InstallIn(SingletonComponent::class)
    interface Dependencies {
        fun attendance(): AttendanceStore
    }

    override suspend fun doWork(): Result {
        val store = EntryPointAccessors.fromApplication(applicationContext, Dependencies::class.java).attendance()
        return when (store.upload()) {
            UploadOutcome.OFFLINE -> Result.retry()
            UploadOutcome.DONE, UploadOutcome.SIGNED_OUT -> Result.success() // signing in asks for the upload again
        }
    }
}

internal class WorkManagerUploads(private val context: Context) : UploadScheduler {
    override fun schedule() {
        val request = OneTimeWorkRequestBuilder<UploadWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        // Replacing a job is safe because an upload may be repeated, and it ends a long wait after failed tries.
        WorkManager.getInstance(context).enqueueUniqueWork("attendance-upload", ExistingWorkPolicy.REPLACE, request)
    }
}
