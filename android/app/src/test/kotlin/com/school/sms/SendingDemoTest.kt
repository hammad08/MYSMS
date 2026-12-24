package com.school.sms

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.ComposeTimeoutException
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.printToString
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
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
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.TimeUnit

/** Sending, from the Home button to the demo server's stand-in for WhatsApp. It runs as [DemoAppTest] does, and uses Class 4 A and Term 2, which the other tests leave alone. */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xhdpi")
class SendingDemoTest {
    @get:Rule(order = 0) val jobs = object : ExternalResource() {
        override fun before() = WorkManagerTestInitHelper.initializeTestWorkManager(ApplicationProvider.getApplicationContext())
    }
    @get:Rule(order = 1) val compose = createAndroidComposeRule<MainActivity>()
    private var cable: Cable? = null
    @After fun unplug() { cable?.cut() }

    @Test fun `the admin sends the reports of a class, corrects a number and tries again`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        val section = find("\"section_id\":\"([^\"]+)\",\"class_name\":\"Class 4\"", call("/attendance/status"))
        val sheet = call("/exams/marks?sectionId=$section&term=2")
        val enrollments = Regex("\"enrollment_id\":\"([^\"]+)").findAll(sheet).map { it.groupValues[1] }.distinct().toList()
        val subjects = Regex("\"class_subject_id\":\"([^\"]+)").findAll(sheet).map { it.groupValues[1] }.distinct().toList()
        assertTrue(sheet, enrollments.size == 3 && subjects.size == 4)
        fun mark(obtained: String?) = """{"enrollment_id":"${enrollments[0]}","class_subject_id":"${subjects[0]}","obtained":$obtained,"is_absent":false}"""
        fun save(entry: String) = call("/exams/marks", "PUT", """{"section_id":"$section","term_no":2,"entries":[$entry]}""")
        save(mark(null))
        val (sana, usman) = listOf("Sana", "Usman").map { find("\"id\":\"([^\"]+)", call("/students?q=$it")) }
        call("/students/$sana", "PATCH", """{"whatsapp_opt_in":false}""")
        call("/students/$usman", "PATCH", """{"whatsapp_number":"+923009999999","whatsapp_opt_in":true}""")

        cable = Cable(3001, 3000)
        signIn("admin", "Manage school")
        fun choose() {
            tap("Send result cards")
            see(hasContentDescription("Class: Choose") and isEnabled())
            compose.onNodeWithContentDescription("Class: Choose").performClick()
            see(hasText("Class\u00A04\u00A0A", substring = true))
            compose.onNodeWithText("Class\u00A04\u00A0A", substring = true).performClick()
            compose.onNodeWithContentDescription("Term: Choose").performClick()
            tap("Term 2")
        }
        choose()
        see(hasText("Marks are missing"))
        compose.onNodeWithText("Next: check", substring = true).assertDoesNotExist()
        compose.onNodeWithContentDescription("Back").performClick()

        save(mark("\"40\""))
        choose()
        see(hasText("Parent has not agreed"))
        tap("Next: check 2 messages")
        see(hasText("The Term 2 result of", substring = true))
        see(hasText("1: Parent has not agreed", substring = true))
        see(hasText("Send 2 result cards") and isEnabled())
        tap("Send 2 result cards")
        see(hasText("1 of 2 sent"))
        see(hasText("Not on WhatsApp"))
        see(hasText("Parent has not agreed"))

        compose.onNodeWithContentDescription("Change number, Usman Ghani").performClick()
        see(hasText("WhatsApp number") and hasSetTextAction())
        compose.waitForIdle()
        compose.onNode(hasText("WhatsApp number") and hasSetTextAction()).assertIsDisplayed().performTextReplacement("0300 5550009") // the form opens there
        compose.onNodeWithText("This is a new number", substring = true).assertExists()
        compose.onNodeWithText("Parent agrees to get messages").performScrollTo().performClick()
        compose.onNodeWithText("Save changes").performClick()
        see(hasText("The number was changed"))
        compose.onNodeWithContentDescription("Try again, Usman Ghani").performClick()
        see(hasText("2 of 2 sent"))
        compose.onNodeWithText("The server could not be used", substring = true).assertDoesNotExist()
        val batch = find("\"id\":\"([^\"]+)", call("/messages/batches?kind=result"))
        val counts = find("\"counts\":\\{([^}]+)", call("/messages/batches/$batch"))
        assertTrue(counts, "\"failed\":0" in counts && "\"skipped\":1" in counts)

        // Whoever has the report is not offered it again.
        compose.onNodeWithText("Back to home").performClick()
        choose()
        see(hasText("already have", substring = true))
        compose.onNodeWithText("Next: check", substring = true).assertDoesNotExist()
    }

    @Test fun `a teacher sends the results of their own class once an admin allows it`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        fun id(json: String) = find("\"id\":\"([^\"]+)", json)
        val section = find("\"section_id\":\"([^\"]+)\",\"class_name\":\"Class 4\"", call("/attendance/status"))
        val teacher = id(call("/teachers", "POST", """{"name":"Class Four","email":"four@demo.test","temporary_password":"demo-password"}"""))
        call("/teacher-assignments", "POST", """{"user_id":"$teacher","section_id":"$section"}""")
        cable = Cable(3001, 3000)
        signIn("four", "Attendance today")
        for (hidden in listOf("Send result cards", "Send a notice", "Send today’s homework")) compose.onNodeWithText(hidden).assertDoesNotExist()

        call("/teachers/$teacher", "PATCH", """{"can_send_results":true}""")
        tap("Marks")
        see(hasText("Term 1"))
        tap("Home")
        tap("Send result cards") // without signing in again
        for (hidden in listOf("Send a notice", "Send today’s homework")) compose.onNodeWithText(hidden).assertDoesNotExist()
        see(hasContentDescription("Class: Choose") and isEnabled())
        compose.onNodeWithContentDescription("Class: Choose").performClick()
        see(hasText("Class\u00A04\u00A0A", substring = true))
        compose.onNodeWithText("Class\u00A05", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Class\u00A04\u00A0A", substring = true).performClick()
        compose.onNodeWithContentDescription("Term: Choose").performClick()
        tap("Term 1")
        tap("Next: check", part = true)
        see(hasText("An admin can unlock them later", substring = true))
        see(hasText("Send ", substring = true) and hasText("result card", substring = true) and isEnabled())
        compose.onNode(hasText("Send ", substring = true) and hasText("result card", substring = true) and isEnabled()).performClick()
        see(hasText("Back to home"))
        val batch = id(call("/messages/batches?kind=result"))
        see(hasText("sent", substring = true))
        val detail = call("/messages/batches/$batch")
        assertTrue(detail, "\"created_by_name\":\"Class Four\"" in detail || teacher in detail || "Class Four" in detail)
        assertTrue("\"locked\":true" in call("/exams/marks?sectionId=$section&term=1"))
        compose.onNodeWithText("Back to home").performClick()
        see(hasText("Send result cards"))
    }

    @Test fun `a notice goes from the admin to everyone, and from a teacher to their class`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        fun write(home: String, title: String) {
            compose.onNodeWithText(home).performScrollTo().performClick()
            see(hasText("Title") and hasSetTextAction() or hasText("Written and sent"))
            if (compose.onAllNodesWithText("Written and sent").fetchSemanticsNodes().isNotEmpty()) tap("Write a notice") // a teacher sees their own first
            see(hasText("Title") and hasSetTextAction())
            compose.onNode(hasText("Title") and hasSetTextAction()).performTextInput(title)
            compose.onNodeWithContentDescription("Notice in English").performScrollTo().performTextInput("The school is closed on Friday.")
            tap("Next: choose who gets it")
            see(hasText("Who gets it?"))
            compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("The school is closed on Friday.", substring = true))
            compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText("Who gets it?"))
        }
        cable = Cable(3001, 3000)
        signIn("admin", "Send a notice")
        write("Send a notice", "Closed on Friday")
        compose.onNodeWithText("All parents").performScrollTo().performClick()
        see(hasText("Send to", substring = true) and isEnabled())
        val count = find("Send to (\\d+) parents", compose.onNode(hasText("Send to", substring = true)).printToString()).toInt()
        assertTrue("$count", count in 7..11)
        tap("Send to $count parents")
        tap("Yes, send to $count parents")
        see(hasText("$count of $count sent"))
        compose.onNodeWithText("Back to home").performClick()
        tap("Messages")
        see(hasText("Closed on Friday", substring = true)) // the history
        see(hasText("Sent to $count parents", substring = true))
        tap("Home")
        see(hasText("Settings"))
        compose.onNodeWithText("Settings").performClick()
        see(hasText("Sign out"))
        compose.onNodeWithText("Sign out").performScrollTo().performClick()

        signIn("teacher", "Send a notice")
        write("Send a notice", "Bring your books")
        compose.onNodeWithText("All parents").assertDoesNotExist()
        compose.onNodeWithText("One section").performScrollTo().performClick()
        see(hasText("Send to", substring = true) and isEnabled())
        val own = find("Send to (\\d+) parents", compose.onNode(hasText("Send to", substring = true)).printToString()).toInt()
        tap("Send to $own parents")
        tap("Yes, send to $own parents")
        see(hasText("$own of $own sent")) // the same page as for the admin
        compose.onNodeWithText("Back to home").performClick()
        tap("Send a notice")
        see(hasText("$own of $own sent"))
        compose.onNodeWithText("Closed on Friday", substring = true).assertDoesNotExist() // the admin's
        tap("Bring your books", part = true)
        see(hasText("Notice sent"))
        val sent = call("/messages/batches?kind=notice")
        assertEquals(sent, 1, Regex("Bring your books").findAll(sent).count())
    }

    private fun tap(text: String, part: Boolean = false) {
        see(hasText(text, substring = part))
        compose.onNodeWithText(text, substring = part).performClick()
    }

    /** The status screen asks the server every few seconds, on a clock that a test moves by hand. */
    private fun see(what: SemanticsMatcher) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(25)
        while (true) try {
            return compose.waitUntilAtLeastOneExists(what, 1000)
        } catch (e: ComposeTimeoutException) {
            if (System.nanoTime() > end) throw AssertionError("Not on the screen: ${what.description}\n" + compose.onAllNodes(isRoot()).printToString(Int.MAX_VALUE), e)
            ShadowLooper.idleMainLooper(4, TimeUnit.SECONDS)
        }
    }

    private fun signIn(who: String, landing: String) {
        see(hasText("Email") and hasSetTextAction())
        compose.onNode(hasText("Email") and hasSetTextAction()).performTextInput("$who@demo.test")
        compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput("demo-password")
        compose.onNodeWithText("Sign in").performClick()
        see(hasText(landing))
    }

    private fun find(pattern: String, text: String) = Regex(pattern).find(text)?.groupValues?.get(1) ?: throw AssertionError("$pattern is not in $text")

    /** What the server itself says, asked directly as the admin. */
    private val http = OkHttpClient()
    private val json = "application/json".toMediaType()
    private val token by lazy { find("\"access_token\":\"([^\"]+)", request("/auth/login", "POST", """{"email":"admin@demo.test","password":"demo-password"}""", null)) }
    private fun call(path: String, method: String = "GET", body: String? = null) = request(path, method, body, token)
    private fun request(path: String, method: String, body: String?, token: String?): String {
        val request = Request.Builder().url(System.getenv("DEMO_API_URL")!!.trimEnd('/') + path).method(method, body?.toRequestBody(json))
        token?.let { request.header("Authorization", "Bearer $it") }
        return http.newCall(request.build()).execute().use { r -> r.body!!.string().also { assertTrue("$method $path: ${r.code} $it", r.isSuccessful) } }
    }

    companion object {
        @JvmStatic @BeforeClass fun keystore() = DemoAppTest.keystore()
    }
}
