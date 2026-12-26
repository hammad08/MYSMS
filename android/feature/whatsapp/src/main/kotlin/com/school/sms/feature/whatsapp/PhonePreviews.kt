package com.school.sms.feature.whatsapp

import com.school.sms.core.database.MarksStore
import com.school.sms.core.database.StudentsStore
import com.school.sms.core.database.about
import com.school.sms.core.database.summary
import com.school.sms.core.database.with
import com.school.sms.core.network.api.Audience
import com.school.sms.core.network.api.AudienceType
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Notice
import com.school.sms.core.network.api.NoticePreview
import com.school.sms.core.network.api.NoticePreviewCounts
import com.school.sms.core.network.api.NoticePreviewTemplateName
import com.school.sms.core.network.api.NoticeRecipient
import com.school.sms.core.network.api.NoticeRecipientDisposition
import com.school.sms.core.network.api.Outcome
import com.school.sms.core.network.api.PublicationStatusStatus
import com.school.sms.core.network.api.ResultRecipient
import com.school.sms.core.network.api.ResultRecipientBlocker
import com.school.sms.core.network.api.ResultRecipientOutcome
import com.school.sms.core.network.api.ResultRecipientPreviousSend
import com.school.sms.core.network.api.ResultRecipientResultStatus
import com.school.sms.core.network.api.ResultSendPreview
import com.school.sms.core.network.api.ResultSendPreviewCounts
import com.school.sms.core.network.api.ResultsApi
import com.school.sms.core.network.api.SettingsApi
import com.school.sms.core.network.api.Student
import kotlinx.coroutines.flow.first
import javax.inject.Inject

/**
 * Who would get what, worked out on the phone while the server cannot be reached. Who has had it already only the server knows; it leaves
 * them out when the send gets there. Null: not enough is on this phone.
 */
class PhonePreviews @Inject constructor(private val results: ResultsApi, private val marks: MarksStore, private val students: StudentsStore, private val settings: SettingsApi) {
    private val Student.hasNumber get() = whatsappNumberMasked.any { it.isDigit() }

    suspend fun reports(section: String, term: Int): ResultSendPreview? {
        val room = results.getSectionResults(section, term).with(marks.changes.first().about(section, term))
        val school = settings.getSchoolSettings().defaultLanguage
        val children = students.inSection(section).associate { it.student.id to it.student }
        val recipients = room.students.map { r ->
            val s = children[r.student.id] ?: return null
            val blockers = listOfNotNull(
                ResultRecipientBlocker.INCOMPLETE_MARKS.takeIf { !r.complete }, ResultRecipientBlocker.SECTION_INCOMPLETE.takeIf { r.complete && !room.complete },
                ResultRecipientBlocker.INVALID_NUMBER.takeIf { !s.hasNumber } ?: ResultRecipientBlocker.OPTED_OUT_STOP.takeIf { s.optedOutByStop } ?: ResultRecipientBlocker.NO_CONSENT.takeIf { !s.whatsappOptIn },
            )
            val outcome = if (term == 3) r.cumulativeOutcome else r.outcome
            ResultRecipient(
                r.student, if (r.complete) ResultRecipientResultStatus.COMPLETE else ResultRecipientResultStatus.INCOMPLETE,
                if (!r.complete || outcome == null) ResultRecipientOutcome.N_A else if (outcome == Outcome.PASS) ResultRecipientOutcome.PASS else ResultRecipientOutcome.FAIL,
                (if (term == 3) r.cumulativePercentage else r.percentage).takeIf { r.complete }, s.whatsappNumberMasked, s.whatsappOptIn && !s.optedOutByStop, s.hasNumber, s.preferredLanguage ?: school,
                blockers.isEmpty(), blockers, null, ResultRecipientPreviousSend.NONE, null,
            )
        }
        val ready = recipients.filter { it.selectable }
        val locked = room.publication.status == PublicationStatusStatus.PUBLISHED
        return ResultSendPreview(
            section, term, locked, !locked, recipients,
            ResultSendPreviewCounts(recipients.size, ready.size, recipients.size - ready.size, 0, ready.count { it.language == Language.EN }, ready.count { it.language == Language.UR }),
        )
    }

    /** One message for a family, as on the server. */
    suspend fun notice(n: Notice, to: Audience): NoticePreview {
        val school = settings.getSchoolSettings().defaultLanguage
        val ref = to.audienceRef?.value
        val children = when (to.audienceType) {
            AudienceType.SECTION -> students.inSection(ref!!).map { it.student }
            else -> students.everyone().map { it.student }.filter { to.audienceType == AudienceType.ALL || (if (to.audienceType == AudienceType.CLASS) it.enrollment.classId else it.id) == ref }
        }.sortedWith(compareBy({ it.name }, { it.id }))
        val leaders = mutableMapOf<String, Student>()
        val recipients = children.map { s ->
            // A teacher sees only the end of a number, so the father has to be the same too.
            val family = s.whatsappNumber ?: "${s.whatsappNumberMasked} ${s.fatherName}"
            val can = s.hasNumber && !s.optedOutByStop && s.whatsappOptIn
            if (can) leaders.getOrPut(family) { s }
            s to family
        }.map { (s, family) ->
            val via = leaders[family].takeIf { s.hasNumber }
            val disposition = when {
                via != null -> if (via.id == s.id) NoticeRecipientDisposition.WILL_SEND else NoticeRecipientDisposition.SAME_FAMILY
                !s.hasNumber -> NoticeRecipientDisposition.SKIPPED_INVALID_NUMBER
                s.optedOutByStop -> NoticeRecipientDisposition.SKIPPED_OPTED_OUT
                else -> NoticeRecipientDisposition.SKIPPED_NO_CONSENT
            }
            NoticeRecipient(s.summary(), s.whatsappNumberMasked, disposition, via?.id, via?.id.takeIf { disposition == NoticeRecipientDisposition.SAME_FAMILY }, null)
        }
        fun count(d: NoticeRecipientDisposition) = recipients.count { it.disposition == d }
        val going = recipients.filter { it.disposition == NoticeRecipientDisposition.WILL_SEND }.map { it.student.id }.toSet()
        val urdu = children.count { it.id in going && (if (n.translation == null) n.language else it.preferredLanguage ?: school) == Language.UR }
        val same = count(NoticeRecipientDisposition.SAME_FAMILY)
        return NoticePreview(
            n.id, if (formOf(n).long) NoticePreviewTemplateName.SCHOOL_NOTICE_PDF else NoticePreviewTemplateName.SCHOOL_NOTICE,
            NoticePreviewCounts(recipients.size, going.size, 0, 0, same, recipients.size - going.size - same, going.size - urdu, urdu), recipients,
        )
    }
}
