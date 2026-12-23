// Generated from openapi/openapi.yaml by backend/scripts/generate-android-client.mjs. Do not edit.
package com.school.sms.core.network.api

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

interface PlatformApi {
    /** Platform WhatsApp configuration (no secrets). Roles: super_admin. */
    @GET("platform/whatsapp/config")
    suspend fun getWhatsAppConfig(): WhatsAppConfig

    /** Set platform WhatsApp configuration and secrets. Roles: super_admin. */
    @PUT("platform/whatsapp/config")
    suspend fun putWhatsAppConfig(@Body body: WhatsAppConfigUpdate): WhatsAppConfig

    /** List message templates. Roles: super_admin. */
    @GET("platform/whatsapp/templates")
    suspend fun listWhatsAppTemplates(): WhatsAppTemplateList

    /** Create a template draft. Roles: super_admin. */
    @POST("platform/whatsapp/templates")
    suspend fun createWhatsAppTemplate(@Body body: WhatsAppTemplateWrite): WhatsAppTemplate

    /** Edit a template draft or record its state. Roles: super_admin. */
    @PATCH("platform/whatsapp/templates/{id}")
    suspend fun updateWhatsAppTemplate(
        @Path("id") id: String,
        @Body body: WhatsAppTemplatePatch,
    ): WhatsAppTemplate

    /** Submit a template to Meta. Roles: super_admin. */
    @POST("platform/whatsapp/templates/{id}/submit")
    suspend fun submitWhatsAppTemplate(@Path("id") id: String): WhatsAppTemplate

    /** Pull approval status from Meta. Roles: super_admin. */
    @POST("platform/whatsapp/templates/sync")
    suspend fun syncWhatsAppTemplates(): WhatsAppTemplateList
}
