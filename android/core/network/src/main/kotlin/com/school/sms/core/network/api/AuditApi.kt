// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.GET
import retrofit2.http.Query

interface AuditApi {
    /** Review important actions. Roles: admin, super_admin. */
    @GET("audit-logs")
    suspend fun listAuditLogs(
        @Query("page") page: Int? = null,
        @Query("page_size") pageSize: Int? = null,
        @Query("entity") entity: String? = null,
        @Query("actor") actor: String? = null,
        @Query("from") from: String? = null,
        @Query("to") to: String? = null,
        @Query("schoolId") schoolId: String? = null,
    ): AuditLogPage
}
