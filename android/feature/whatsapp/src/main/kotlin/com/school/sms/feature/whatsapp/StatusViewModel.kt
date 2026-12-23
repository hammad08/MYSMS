package com.school.sms.feature.whatsapp

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.network.ApiResult
import com.school.sms.core.network.api.BatchDetail
import com.school.sms.core.network.api.BatchStatus
import com.school.sms.core.network.api.Message
import com.school.sms.core.network.api.MessagingApi
import com.school.sms.core.network.api.StudentsApi
import com.school.sms.core.network.apiCall
import com.school.sms.core.ui.page.PageViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import javax.inject.Inject

const val BATCH_ID = "batchId"

/** [contacts] by student, for the messages whose number is not on WhatsApp. */
data class SendStatus(val batch: BatchDetail, val contacts: Map<String, Contact> = emptyMap()) {
    val sent get() = batch.counts.run { sent + delivered + read }
    /** Parents a message was made for that could go out. */
    val outOf get() = batch.counts.run { sent + delivered + read + failed + pending }
    val notSent get() = batch.counts.run { skipped + cancelled }
    val sending get() = batch.status == BatchStatus.SENDING
    fun trouble(m: Message) = m.trouble(contacts[m.studentId])
}

/** A value of what was sent, such as the term or the notice. */
internal fun JsonObject.text(name: String): String? = get(name)?.jsonPrimitive?.contentOrNull
internal fun JsonObject.number(name: String): Int? = get(name)?.jsonPrimitive?.intOrNull

@HiltViewModel
class StatusViewModel @Inject constructor(saved: SavedStateHandle, private val api: MessagingApi, private val students: StudentsApi) : PageViewModel<SendStatus>() {
    private val id = saved.get<String>(BATCH_ID)!!
    private val contacts = mutableMapOf<String, Contact>()

    /** When the screen comes back: a number may have been corrected meanwhile. */
    fun resumed() {
        contacts.clear()
        refresh()
    }

    override suspend fun fetch(): SendStatus {
        val batch = api.getMessageBatch(id)
        for (m in batch.messages.filter { it.trouble() == Trouble.NOT_ON_WHATSAPP && it.studentId !in contacts }.take(LOOKED_UP)) {
            val r = apiCall { students.getStudent(m.studentId) }
            if (r is ApiResult.Success) contacts[m.studentId] = Contact(r.value.whatsappNumberMasked, r.value.whatsappOptIn)
        }
        return SendStatus(batch, contacts.toMap())
    }

    fun retry(message: String) = change(conflict = R.string.wa_retry_refused) { api.retryMessage(message) }

    fun retryAll() = change(conflict = R.string.wa_retry_refused) { api.retryFailedInBatch(id) }

    private companion object { const val LOOKED_UP = 30 }
}
