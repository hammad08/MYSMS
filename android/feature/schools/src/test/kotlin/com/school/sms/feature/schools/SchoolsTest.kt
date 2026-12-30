package com.school.sms.feature.schools

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.network.api.AdminUpdate
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.Pagination
import com.school.sms.core.network.api.School
import com.school.sms.core.network.api.SchoolCreate
import com.school.sms.core.network.api.SchoolsApi
import com.school.sms.core.network.api.StaffUser
import com.school.sms.core.network.api.StaffUserPage
import com.school.sms.core.network.api.StaffUserRole
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException
import com.school.sms.core.ui.R as UiR

@OptIn(ExperimentalCoroutinesApi::class)
class SchoolsTest {
    private val api = mockk<SchoolsApi>()
    private val school = School("s1", "Green Valley", Language.UR, true, null, true, 4, null, "08:30", null, "2026-12-29T04:00:00Z")
    private val hina = StaffUser("a1", "Hina", "hina@green.test", null, StaffUserRole.ADMIN, Language.UR, true, "2026-12-29T04:00:00Z", false, false, false)

    @Before fun before() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        coEvery { api.getSchool("s1") } returns school
        coEvery { api.listSchoolAdmins("s1", any(), any()) } returns StaffUserPage(listOf(hina), Pagination(1, 200, 1, 1))
    }
    @After fun after() = Dispatchers.resetMain()

    private fun model(id: String) = SchoolViewModel(SavedStateHandle(mapOf(SchoolViewModel.ID to id)), api).also { it.refresh() }
    private fun refuse(status: Int, details: String = "[]") = HttpException(Response.error<Any>(status, """{"error":{"code":"conflict","message":"m","details":$details,"request_id":"r"}}""".toResponseBody()))

    @Test fun `a new school comes with a login whose password is the one that was sent`() {
        val sent = slot<SchoolCreate>()
        coEvery { api.createSchool(capture(sent)) } returns school
        val m = model(SchoolViewModel.NEW)
        assertNull(m.state.value.data!!.school)
        m.create(" Green Valley ", Language.UR, " Hina ", "hina@green.test")
        val login = m.login.value!!
        assertEquals(listOf("Green Valley", "Hina", "hina@green.test"), listOf(login.school, login.name, login.email))
        assertEquals(login.password, sent.captured.firstAdmin.temporaryPassword)
        assertEquals("Green Valley", sent.captured.name)
        assertEquals("the same screen now shows the school", listOf(hina), m.state.value.data!!.admins)
        assertFalse(login.password in login.toString())
    }

    @Test fun `without an answer or with a name or email that is taken there is no login, and the reason is told apart`() {
        val m = model(SchoolViewModel.NEW)
        fun message(e: Exception): Int? {
            coEvery { api.createSchool(any()) } throws e
            m.create("Green Valley", Language.EN, "Hina", "hina@green.test")
            return m.state.value.message
        }
        assertEquals(R.string.schools_name_taken, message(refuse(409, """[{"field":"name","code":"taken","message":"m"}]""")))
        assertEquals(R.string.schools_email_taken, message(refuse(409)))
        assertEquals(R.string.schools_invalid, message(refuse(422)))
        assertEquals(UiR.string.ui_offline, message(IOException()))
        assertNull(m.login.value)
        assertNull(m.state.value.data!!.school)
    }

    @Test fun `a new password is shown once and only after the server took it`() {
        val m = model("s1")
        val sent = slot<AdminUpdate>()
        var closed = 0
        coEvery { api.updateSchoolAdmin("s1", "a1", any()) } throws IOException()
        m.newPassword(hina, null) { closed++ }
        assertNull(m.login.value); assertEquals(0, closed)
        coEvery { api.updateSchoolAdmin("s1", "a1", capture(sent)) } returns hina
        m.newPassword(hina, null) { closed++ }
        assertEquals(sent.captured.temporaryPassword, m.login.value!!.password); assertEquals(1, closed)
        assertNull("not on a screen opened later", model("s1").login.value)
        coVerify(exactly = 0) { api.createSchool(any()) }
    }

    @Test fun `a password that the owner typed is sent and shown as it is, or refused with a reason`() {
        val m = model("s1")
        val sent = slot<AdminUpdate>()
        coEvery { api.updateSchoolAdmin("s1", "a1", any()) } throws refuse(422)
        m.newPassword(hina, "aaaaaaaaaa") {}
        assertEquals(R.string.schools_password_weak, m.state.value.message)
        assertNull(m.login.value)
        coEvery { api.updateSchoolAdmin("s1", "a1", capture(sent)) } returns hina
        m.newPassword(hina, "Blue-river-42") {}
        assertEquals("Blue-river-42", sent.captured.temporaryPassword)
        assertEquals("Blue-river-42", m.login.value!!.password)
    }

    @Test fun `passwords are long, readable and different each time`() {
        val many = List(2000) { newPassword() }
        assertEquals(many.size, many.toSet().size)
        many.forEach { assertTrue(it, Regex("[A-Z][a-z2-9]{3}(-[a-z2-9]{4}){2}").matches(it) && it.any(Char::isDigit) && it.none { c -> c in "ilo01ILO" }) }
    }
}
