package com.school.sms.feature.whatsapp

import androidx.annotation.StringRes
import com.school.sms.core.network.api.Message
import com.school.sms.core.network.api.MessageStatus
import com.school.sms.core.network.api.NoticeRecipient
import com.school.sms.core.network.api.NoticeRecipientDisposition
import com.school.sms.core.network.api.ResultRecipient
import com.school.sms.core.network.api.ResultRecipientBlocker

/** What staff can do about a message that did not reach a parent; [label] is on the button. */
enum class Fix(@StringRes val label: Int, private val adminOnly: Boolean = false) {
    MARKS(R.string.wa_fix_marks), ADD_NUMBER(R.string.wa_fix_add_number, true), CHANGE_NUMBER(R.string.wa_fix_change_number, true), CONSENT(R.string.wa_fix_consent, true),
    RETRY(R.string.wa_fix_retry),

    /** The parent may already have it, so it asks first. */
    RETRY_ANYWAY(R.string.wa_fix_retry),

    /** The message cannot be repeated; sending from the start makes a new one. */
    SEND_ANEW(R.string.wa_fix_anew);

    /** Numbers and consent are part of the student's record, which only admins change. */
    fun open(admin: Boolean) = admin || !adminOnly
}

/** Why a parent has no message, in words for staff. */
enum class Trouble(@StringRes val text: Int, val fix: Fix?) {
    MARKS_MISSING(R.string.wa_marks_missing, Fix.MARKS),
    NO_NUMBER(R.string.wa_no_number, Fix.ADD_NUMBER),
    WRONG_NUMBER(R.string.wa_wrong_number, Fix.CHANGE_NUMBER),
    NOT_AGREED(R.string.wa_not_agreed, Fix.CONSENT),
    STOPPED(R.string.wa_stopped, null),

    NOT_ON_WHATSAPP(R.string.wa_not_on_whatsapp, Fix.CHANGE_NUMBER),
    NUMBER_CHANGED(R.string.wa_number_changed, Fix.RETRY),
    NO_CONNECTION(R.string.wa_no_connection, Fix.RETRY),
    MAYBE_ARRIVED(R.string.wa_maybe_arrived, Fix.RETRY_ANYWAY),
    NOT_APPROVED(R.string.wa_not_approved, Fix.RETRY),
    ACCOUNT(R.string.wa_account, Fix.RETRY),
    FILE_GONE(R.string.wa_file_gone, Fix.SEND_ANEW),
    NOT_DELIVERED(R.string.wa_not_delivered, Fix.RETRY),

    CANCELLED(R.string.wa_cancelled, null),
    REPLACED(R.string.wa_replaced, null),
    WITHDRAWN(R.string.wa_withdrawn, null),
}

/** The parent's number and consent as they are now; a message keeps the number it was sent to. */
data class Contact(val masked: String, val agreed: Boolean)

/** Meta's own codes for a number that cannot get WhatsApp messages, as in backend/src/whatsapp/meta/classify.ts. */
private val NUMBER_CODES = setOf("INVALID_NUMBER", "META_131026", "META_131021", "META_131030", "META_1013", "META_133010")

/** The server masks a missing number as "****". */
private val String.hasNumber get() = any { it.isDigit() }

/** Null when the message is under way or has arrived. [now] tells whether the number was corrected since. */
internal fun Message.trouble(now: Contact? = null): Trouble? = when (status) {
    MessageStatus.FAILED -> when {
        errorCode in NUMBER_CODES -> when {
            now == null || now.masked == recipientMasked -> Trouble.NOT_ON_WHATSAPP
            !now.masked.hasNumber -> Trouble.NO_NUMBER
            !now.agreed -> Trouble.NOT_AGREED
            else -> Trouble.NUMBER_CHANGED
        }
        errorCode == "DELIVERY_UNKNOWN" -> Trouble.MAYBE_ARRIVED
        errorCode in setOf("RATE_LIMITED", "SERVER_ERROR", "NETWORK_ERROR", "TRANSIENT_ERROR") -> Trouble.NO_CONNECTION
        errorCode in setOf("TEMPLATE_NOT_APPROVED", "TEMPLATE_PARAMS_INVALID") -> Trouble.NOT_APPROVED
        errorCode == "AUTH_ERROR" -> Trouble.ACCOUNT
        errorCode == "MEDIA_ERROR" -> Trouble.FILE_GONE
        else -> Trouble.NOT_DELIVERED
    }
    MessageStatus.SKIPPED, MessageStatus.CANCELLED -> when (errorCode) {
        "NO_NUMBER" -> Trouble.NO_NUMBER
        "INVALID_NUMBER" -> Trouble.WRONG_NUMBER
        "OPTED_OUT" -> Trouble.STOPPED
        "NO_CONSENT" -> Trouble.NOT_AGREED
        "REPLACED" -> Trouble.REPLACED
        "RESULT_WITHDRAWN" -> Trouble.WITHDRAWN
        else -> Trouble.CANCELLED
    }
    MessageStatus.PENDING, MessageStatus.SENT, MessageStatus.DELIVERED, MessageStatus.READ -> null
}

/** Null when the report can go out, has gone out, or waits only for the marks of other children. [failed] is this child's failed message. */
internal fun ResultRecipient.trouble(failed: Message?): Trouble? = when {
    ResultRecipientBlocker.INCOMPLETE_MARKS in blockers -> Trouble.MARKS_MISSING
    ResultRecipientBlocker.ALREADY_SENT in blockers -> null
    ResultRecipientBlocker.INVALID_NUMBER in blockers -> if (!recipientMasked.hasNumber) Trouble.NO_NUMBER else Trouble.WRONG_NUMBER
    ResultRecipientBlocker.OPTED_OUT_STOP in blockers -> Trouble.STOPPED
    ResultRecipientBlocker.NO_CONSENT in blockers -> Trouble.NOT_AGREED
    ResultRecipientBlocker.SEND_FAILED in blockers -> failed?.trouble(Contact(recipientMasked, consent)) ?: Trouble.NOT_DELIVERED
    else -> null
}

internal fun NoticeRecipient.trouble(failed: Message?): Trouble? = when (disposition) {
    NoticeRecipientDisposition.SKIPPED_NO_CONSENT -> Trouble.NOT_AGREED
    NoticeRecipientDisposition.SKIPPED_INVALID_NUMBER -> if (!recipientMasked.hasNumber) Trouble.NO_NUMBER else Trouble.WRONG_NUMBER
    NoticeRecipientDisposition.SKIPPED_OPTED_OUT -> Trouble.STOPPED
    NoticeRecipientDisposition.SEND_FAILED -> failed?.trouble() ?: Trouble.NOT_DELIVERED
    NoticeRecipientDisposition.WILL_SEND, NoticeRecipientDisposition.ALREADY_SENT, NoticeRecipientDisposition.SAME_FAMILY -> null
}
