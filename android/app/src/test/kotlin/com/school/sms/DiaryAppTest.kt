package com.school.sms

import androidx.compose.ui.test.ComposeTimeoutException
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.printToString
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.school.sms.core.ui.SchoolTime
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNotNull
import org.junit.BeforeClass
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

/** The diary in the whole app against a fresh demo server, started the way [DemoAppTest] says. */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xhdpi")
class DiaryAppTest {
    @get:Rule(order = 0) val jobs = object : ExternalResource() {
        override fun before() = WorkManagerTestInitHelper.initializeTestWorkManager(ApplicationProvider.getApplicationContext())
    }
    @get:Rule(order = 1) val compose = createAndroidComposeRule<MainActivity>()
    private var cable: Cable? = null
    @After fun unplug() { cable?.cut() }

    @Test fun `teachers see and write only what is theirs, and only who may send can send`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        val admin = token("admin")
        val today = SchoolTime.today()
        // 5 A belongs to the demo teacher, who may send. The Maths teacher made here has one subject of it and may not. Neither has 5 B.
        fun section(name: String) = first(call("/sections?page_size=200", admin).split("},{").single { "\"class_name\":\"Class 5\"" in it && "\"name\":\"$name\"" in it }, "id")
        fun subject(name: String) = first(call("/subjects", admin).split("},{").single { "\"name\":\"$name\"" in it }, "id")
        val mine = section("A")
        val other = section("B")
        call("/diary", admin, """{"section_id":"$other","date":"$today","lines":[{"subject_id":"${subject("English")}","homework":"Only for 5 B"}]}""")
        val maths = first(call("/teachers", admin, """{"name":"Maths Teacher","email":"maths@demo.test","temporary_password":"demo-password","can_send_diary":false}"""), "id")
        call("/teacher-assignments", admin, """{"user_id":"$maths","section_id":"$mine","subject_id":"${subject("Maths")}"}""")

        signIn("teacher")
        openDiary()
        see(hasText("+ English"))
        write("English", "Write 5 sentences")
        see(hasText("Write 5 sentences"))
        see(hasText("Saved. Nothing goes to parents until you send."))
        compose.onNodeWithContentDescription("Choose class", substring = true).performClick()
        see(hasText("Open Class\u00A05\u00A0A", substring = true) or hasText("Open ", substring = true))
        compose.onNodeWithText("B", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Cancel").performClick()
        signOut()

        signIn("maths")
        openDiary()
        see(hasText("Write 5 sentences"))
        compose.onNodeWithContentDescription("Edit English homework").assertDoesNotExist()
        compose.onNodeWithText("+ Urdu").assertDoesNotExist()
        compose.onNodeWithText("Only for 5 B").assertDoesNotExist()
        write("Maths", "Exercise 4.2")
        see(hasText("Exercise 4.2"))
        see(hasText("Saved. Parents have not been sent it.", substring = true))
        compose.onNodeWithText("Send diary", substring = true).assertDoesNotExist()
        signOut()

        // The screen hides what the server refuses; the server is asked here directly.
        val teacher = token("maths")
        assertTrue("forbidden" in call("/diary?sectionId=$other", teacher))
        val id = first(call("/diary?sectionId=$mine&date=$today", teacher), "id")
        assertTrue("forbidden" in call("/diary/$id/send", teacher, "{}"))

        signIn("teacher")
        openDiary()
        see(hasText("Exercise 4.2"))
        compose.onNodeWithText("Send diary to ", substring = true).performClick()
        ShadowSystemClock.advanceBy(Duration.ofSeconds(1))
        compose.onNodeWithText("Yes, send to ", substring = true).performClick()
        see(hasText("On its way to ", substring = true))
        assertEquals("2", Regex("\"last_sent_version\":(\\d+)").find(call("/diary/$id", admin))!!.groupValues[1])
        compose.onNodeWithContentDescription("Edit English homework").performClick()
        see(hasText("Homework") and hasSetTextAction())
        compose.onNode(hasText("Homework") and hasSetTextAction()).performTextReplacement("Write 6 sentences")
        compose.onNodeWithText("Save English").performScrollTo().performClick()
        see(hasText("Changed since it was sent. Parents have the older text."))
        see(hasText("Send the changed diary to ", substring = true))
        assertTrue("Exercise 4.2" in call("/diary/$id", admin))
    }

    private fun openDiary() {
        compose.onNodeWithText("Diary").performClick()
        see(hasText("Class\u00A05\u00A0A", substring = true))
    }

    private fun write(subject: String, homework: String) {
        see(hasText("+ $subject"))
        compose.onNodeWithText("+ $subject").performScrollTo().performClick()
        compose.onNode(hasText("Homework") and hasSetTextAction()).performTextInput(homework)
        compose.onNodeWithText("Save $subject").performScrollTo().performClick()
        compose.waitUntilDoesNotExist(hasText("Save $subject"), WAIT)
    }

    private fun signIn(who: String) {
        see(hasText("Email") and hasSetTextAction())
        compose.onNode(hasText("Email") and hasSetTextAction()).performTextInput("$who@demo.test")
        compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput("demo-password")
        compose.onNodeWithText("Sign in").performClick()
        see(hasText("Attendance today"))
    }

    private fun signOut() {
        compose.onNodeWithText("Home").performClick()
        see(hasContentDescription("Sign out"))
        compose.onNodeWithContentDescription("Sign out").performClick()
    }

    private fun see(what: SemanticsMatcher) = try {
        compose.waitUntilAtLeastOneExists(what, WAIT)
    } catch (e: ComposeTimeoutException) {
        throw AssertionError("Not on the screen: ${what.description}\n" + compose.onAllNodes(isRoot()).printToString(Int.MAX_VALUE), e)
    }

    private val http = OkHttpClient()
    private fun first(json: String, name: String) = Regex("\"$name\":\"([^\"]+)").find(json)!!.groupValues[1]
    private fun token(who: String) = first(call("/auth/login", null, """{"email":"$who@demo.test","password":"demo-password"}"""), "access_token")
    private fun call(path: String, token: String?, body: String? = null): String {
        val request = Request.Builder().url(System.getenv("DEMO_API_URL")!!.trimEnd('/') + path)
        if (token != null) request.header("Authorization", "Bearer $token")
        if (body != null) request.post(body.toRequestBody("application/json".toMediaType()))
        return http.newCall(request.build()).execute().use { it.body!!.string() }
    }

    companion object {
        private const val WAIT = 15_000L
        @JvmStatic @BeforeClass fun keystore() = DemoAppTest.keystore()
    }
}
