// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.GET

interface HomeApi {
    /** What is left to do today, for the Home screen. Roles: admin, teacher. */
    @GET("home")
    suspend fun getHome(): HomeSummary
}
