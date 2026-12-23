// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT

interface GradingApi {
    /** Active grading scheme with bands. Roles: admin. */
    @GET("grading")
    suspend fun getGrading(): GradingScheme

    /** Replace pass mark and edit grade bands. Roles: admin. */
    @PUT("grading")
    suspend fun putGrading(@Body body: GradingUpdate): GradingScheme

    /** Apply the 33, 40 or 50 percent preset. Roles: admin. */
    @POST("grading/apply-preset")
    suspend fun applyGradingPreset(@Body body: ApplyPresetRequest): GradingScheme

    /** List the three built-in presets. Roles: admin. */
    @GET("grading/presets")
    suspend fun listGradingPresets(): GradingPresetList
}
