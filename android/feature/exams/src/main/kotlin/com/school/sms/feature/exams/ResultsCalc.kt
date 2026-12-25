package com.school.sms.feature.exams

import com.school.sms.core.database.ChangeState
import com.school.sms.core.database.MarkChange
import com.school.sms.core.database.MarkText
import com.school.sms.core.network.api.CumulativeSubject
import com.school.sms.core.network.api.GradeBand
import com.school.sms.core.network.api.Outcome
import com.school.sms.core.network.api.PublicationStatusStatus
import com.school.sms.core.network.api.SectionResult
import com.school.sms.core.network.api.SectionResultGrading
import com.school.sms.core.network.api.StudentResult
import com.school.sms.core.network.api.SubjectResult
import java.math.BigDecimal
import java.math.RoundingMode

/**
 * The same calculation as `backend/src/results/results.calc.ts`, for marks that the school does not have yet. Both are tested with
 * `openapi/results-cases.json`: whoever changes one of them has to change the other.
 */
private val WHOLE = BigDecimal(100)
private fun two(n: BigDecimal) = n.setScale(2, RoundingMode.HALF_UP).toPlainString()
private fun sum(of: List<String?>) = of.fold(BigDecimal.ZERO) { a, n -> a + n!!.toBigDecimal() }

private fun percentOf(obtained: BigDecimal, max: BigDecimal): BigDecimal = if (max.signum() <= 0) BigDecimal.ZERO else (obtained * WHOLE).divide(max, 2, RoundingMode.HALF_UP)

/** Exact: 98.99 of 300 rounds to 33.00%, but it is less than 33%. */
private fun SectionResultGrading.passes(obtained: BigDecimal, max: BigDecimal) = obtained * WHOLE >= max * BigDecimal(passMark)

private fun SectionResultGrading.band(percent: BigDecimal): GradeBand = bands.first { percent >= it.minPct.toBigDecimal() && percent <= it.maxPct.toBigDecimal() }

/** What failed never shows the grade of a pass. */
private fun SectionResultGrading.grade(percent: BigDecimal, passed: Boolean): String {
    val band = band(percent)
    return if (passed || band.isFail) band.grade else (bands.filter { it.isFail }.maxByOrNull { it.maxPct.toBigDecimal() } ?: band).grade
}

/** One subject in one term. An absent child has 0. Without a maximum there is nothing to calculate, so the mark is missing. */
private class Entered(max: String?, obtained: String?, val absent: Boolean) {
    val max = max?.toBigDecimal() ?: BigDecimal.ZERO
    val obtained = when {
        this.max.signum() <= 0 -> null
        absent -> BigDecimal.ZERO
        else -> obtained?.toBigDecimal()
    }

    fun with(mark: String?) = when (mark) {
        null -> this
        MarkText.NONE -> Entered(two(max), null, false)
        MarkText.ABSENT -> Entered(two(max), null, true)
        else -> Entered(two(max), mark, false)
    }
}

/** This result with other marks. [mark] is the new mark for a term and a subject as [MarkText], or null where it stays. The rank stays as it was. */
internal fun StudentResult.with(grading: SectionResultGrading, mark: (term: Int, subject: String) -> String?): StudentResult {
    val subjects = subjects.map { s ->
        val c = Entered(s.max, s.obtained, s.isAbsent).with(mark(termNo, s.subject))
        if (c.obtained == null) return@map SubjectResult(s.subject, two(c.max), null, false, null, null, null, null)
        val percent = percentOf(c.obtained, c.max)
        val passed = !c.absent && grading.passes(c.obtained, c.max)
        SubjectResult(s.subject, two(c.max), two(c.obtained), c.absent, two(percent), grading.grade(percent, passed), passed, if (c.absent) "ABS" else two(c.obtained))
    }
    val together = cumulative?.map { s ->
        val cells = TERMS.map { t -> Entered(s.termMax[t - 1], s.termObtained[t - 1], s.termAbsent[t - 1]).with(mark(t, s.subject)) }
        val (o, m) = cells.takeIf { all -> all.none { it.obtained == null } }?.let { all -> all.sumOf { it.obtained!! } to all.sumOf { it.max } } ?: (null to null)
        val percent = if (o == null) null else percentOf(o, m!!)
        val passed = o?.let { grading.passes(it, m!!) }
        CumulativeSubject(
            s.subject, m?.let(::two), o?.let(::two), percent?.let(::two), percent?.let { grading.grade(it, passed!!) }, passed,
            cells.map { two(it.max) }, cells.map { it.obtained?.let(::two) }, cells.map { it.absent && it.obtained != null },
        )
    }
    val counted = subjects.filter { it.obtained != null }
    val full = subjects.isNotEmpty() && counted.size == subjects.size
    val total = sum(counted.map { it.obtained })
    val max = sum(counted.map { it.max })
    val percent = if (full) percentOf(total, max) else null
    val pass = subjects.all { it.passed == true }
    val allTerms = together?.isNotEmpty() == true && together.all { it.obtainedTotal != null }
    val all = if (allTerms) percentOf(sum(together!!.map { it.obtainedTotal }), sum(together.map { it.maxTotal })) else null
    val allPass = together?.all { it.passed == true } == true
    return copy(
        subjects = subjects, totalMax = two(max), totalObtained = two(total), percentage = percent?.let(::two),
        outcome = percent?.let { if (pass) Outcome.PASS else Outcome.FAIL }, overallGrade = percent?.takeIf { pass }?.let { grading.band(it).grade },
        cumulative = together, cumulativePercentage = all?.let(::two), cumulativeGrade = all?.takeIf { allPass }?.let { grading.band(it).grade },
        cumulativeOutcome = all?.let { if (allPass) Outcome.PASS else Outcome.FAIL },
        complete = full && (together == null || allTerms),
        missingSubjects = (subjects.filter { it.obtained == null }.map { it.subject } + together.orEmpty().filter { it.obtainedTotal == null }.map { it.subject }).distinct(),
    )
}

/** Marks of this phone that are not in what was read of the school's results. For Term 3 the terms before it count as well. */
internal fun List<MarkChange>.about(section: String, term: Int) =
    filter { it.sectionId == section && (it.termNo == term || term == 3) && (it.state == ChangeState.WAITING || it.state == ChangeState.SENT) }

/** A class with the marks of this phone in it. Equal percentages share a rank and the next one is left out, as at the school. */
internal fun SectionResult.with(changes: List<MarkChange>): SectionResult {
    val grading = grading ?: return this
    val mine = changes.about(sectionId, termNo)
    // Locked results do not change any more: the school will refuse these marks and say so.
    if (mine.isEmpty() || publication.status == PublicationStatusStatus.PUBLISHED) return this
    val marks = mine.associateBy({ Triple(it.studentId, it.termNo, it.subject) }, { it.value })
    val results = students.map { r -> r.with(grading) { term, subject -> marks[Triple(r.student.id, term, subject)] } }
    val scores = results.mapNotNull { it.percentage?.toBigDecimal() }
    val complete = results.isNotEmpty() && results.all { it.percentage != null }
    val status = publication.copy(status = if (complete) PublicationStatusStatus.COMPLETE else PublicationStatusStatus.DRAFT)
    return copy(
        publication = status, complete = complete,
        students = results.map { r -> r.copy(publication = status, rank = r.percentage?.toBigDecimal()?.let { own -> scores.count { it > own } + 1 }) },
    )
}
