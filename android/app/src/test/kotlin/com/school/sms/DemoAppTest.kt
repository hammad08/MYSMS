package com.school.sms

import android.app.Application
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.ComposeTimeoutException
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.school.sms.core.ui.SchoolTime
import com.school.sms.nav.camera
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNotNull
import org.junit.Assume.assumeTrue
import org.junit.BeforeClass
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowNetworkCapabilities
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.ServerSocket
import java.net.Socket
import java.security.Key
import java.security.KeyStoreSpi
import java.security.Provider
import java.security.SecureRandom
import java.security.Security
import java.security.cert.Certificate
import java.security.spec.AlgorithmParameterSpec
import java.time.DayOfWeek
import java.util.Collections
import java.util.Date
import java.util.Enumeration
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import javax.crypto.KeyGeneratorSpi
import javax.crypto.SecretKey
import kotlin.concurrent.thread

/**
 * The whole app, from MainActivity down. All but the first test need a fresh demo server (`npm run demo` in backend/). The
 * app reaches it through a cable on port 3001 that a test can pull out:
 * DEMO_API_URL=http://localhost:3000/api/v1/ gradle :app:testDebugUnitTest -PschoolApiUrl=http://localhost:3001/api/v1/
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE) // real text sizes, so that taps land where they would on a phone
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xhdpi")
class DemoAppTest {
    /** Robolectric does not run the start-up provider that sets WorkManager up on a phone. Jobs are kept here and never run by themselves. */
    @get:Rule(order = 0) val jobs = object : ExternalResource() {
        override fun before() = phone()
    }
    @get:Rule(order = 1) val compose = createAndroidComposeRule<MainActivity>()
    private val saved get() = ApplicationProvider.getApplicationContext<Application>().getSharedPreferences("session", 0).getString("value", null)

    @Test fun `opens at sign-in, also after changing the language`() {
        compose.onNodeWithText("اردو").performClick()
        compose.waitUntilAtLeastOneExists(hasText("سائن ان کریں"))
        compose.onNodeWithText("English").performClick()
        compose.waitUntilAtLeastOneExists(hasText("Sign in"))
    }

    @Test fun `each person signs in to their own screen and out again`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        for ((who, landing) in listOf("teacher" to "Attendance today", "admin" to "Manage school", "gate" to "All scans are uploaded.")) {
            signIn(who, landing)
            assertFalse("the token is stored as text", saved!!.contains("eyJhbGci")) // how every token begins; three letters alone turn up in ciphertext by chance
            when (who) {
                "teacher" -> {
                    compose.waitUntilAtLeastOneExists(hasText("Not marked yet") or hasText("Saved:", substring = true) or hasText("weekly holiday", substring = true), WAIT)
                    compose.onNodeWithContentDescription("Sign out").performClick()
                }
                "admin" -> {
                    compose.waitUntilAtLeastOneExists(hasText("taken attendance", substring = true) or hasText("weekly holiday", substring = true), WAIT)
                    compose.onNodeWithText("Settings").performClick()
                    compose.onNodeWithText("Sign out").performScrollTo().performClick()
                }
                else -> compose.onNodeWithText("Sign out").performClick()
            }
            compose.waitUntilAtLeastOneExists(hasText("Sign in"), WAIT)
            assertNull(saved)
        }
    }

    @Test fun `attendance marked without internet arrives later, and a later change needs a reason`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        assumeTrue("no attendance on the weekly holiday", SchoolTime.today().dayOfWeek != DayOfWeek.SUNDAY)
        cable = Cable(3001, 3000)
        signIn("teacher", "Attendance today")
        see(hasText("Not marked yet"))
        tab("Attendance")
        val mine = hasText("Class\u00A05\u00A0A", substring = true) and hasClickAction()
        see(mine)
        // The class list is fetched ahead; opening the class once shows that it is there.
        compose.onNode(mine).performClick()
        see(hasText("Ali Raza"))
        compose.onNodeWithContentDescription("Back").performClick()

        cable!!.cut()
        see(mine)
        compose.onNode(mine).performClick()
        see(hasText("Ali Raza"))
        compose.onAllNodesWithText("Absent")[0].performClick()
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Save before you leave?"))
        compose.onNodeWithText("Save and leave").performClick()
        tab("Home")
        see(hasText("entries are only on this phone", substring = true)) // 7, or 8 with the student of another test
        assertFalse(""""saved":true""" in status())

        cable = Cable(3001, 3000)
        tab("Attendance")
        compose.onNode(mine).performClick()
        see(hasText("Saved on this phone at", substring = true) or hasText("Saved at", substring = true)) // the upload may be quicker
        compose.onNodeWithContentDescription("Back").performClick()
        compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED).moveToState(Lifecycle.State.RESUMED) // as when coming back to the app
        see(hasText("Saved: 1 absent"))
        tab("Home")
        see(hasText("Saved: 1 absent"))
        compose.onNodeWithText("only on this phone", substring = true).assertDoesNotExist()
        tab("Attendance")
        assertTrue(""""saved":true""" in status())

        compose.onNode(mine).performClick()
        see(hasText("Saved at", substring = true))
        compose.onAllNodesWithText("Late")[0].performClick()
        compose.onNodeWithText("Save attendance").performClick()
        see(hasText("Change 1 saved entry?"))
        compose.onNode(hasText("Reason") and hasSetTextAction()).performTextInput("Came at nine")
        compose.onNodeWithText("Save the change").performClick()
        see(hasText("Saved at", substring = true))
        assertTrue(""""late":1""" in call("/attendance/daily?sectionId=$section&date=${SchoolTime.today()}"))
    }

    @Test fun `cards scanned without internet, in class and at the gate, arrive later`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        assumeTrue("no attendance on the weekly holiday", SchoolTime.today().dayOfWeek != DayOfWeek.SUNDAY)
        lateinit var show: (String) -> Unit
        val real = camera
        camera = { onCard, _ -> show = onCard }
        try {
            fun admin(path: String) = call(path, adminToken)
            fun first(json: String, name: String) = Regex("\"$name\":\"([^\"]+)").find(json)!!.groupValues[1]
            val cards = listOf("Omar", "Sana", "Usman").associateWith { first(admin("/students/${first(admin("/students?q=$it"), "id")}/qr"), "token") }
            val today = SchoolTime.today()

            cable = Cable(3001, 3000)
            signIn("gate", "All scans are uploaded.")
            compose.runOnUiThread { show(cards.getValue("Omar")) }
            see(hasText("Omar Farooq"))
            cable!!.cut()
            compose.runOnUiThread { show("https://example.com") }
            see(hasText("This is not a student card of the school."))
            compose.runOnUiThread { show(cards.getValue("Sana")) }
            see(hasText("Card scanned"))
            see(hasText("1 scan is kept on this phone", substring = true))
            compose.onNodeWithText("Sign out").performClick()
            see(hasText("Sign out now?"))
            compose.onAllNodesWithText("Sign out").onLast().performClick()

            cable = Cable(3001, 3000)
            signIn("admin", "Manage school")
            see(hasText("taken attendance", substring = true))
            compose.onNodeWithText("Scan student cards").performClick()
            see(hasText("Hold the card inside the frame.")) // nothing was asked
            val fetched = System.nanoTime() + TimeUnit.SECONDS.toNanos(3) // the lists of the classes come meanwhile
            compose.waitUntil(WAIT) { compose.onAllNodes(isRoot()).fetchSemanticsNodes(); System.nanoTime() > fetched }
            cable!!.cut()
            compose.runOnUiThread { show(cards.getValue("Sana")); show(cards.getValue("Usman")) }
            see(hasText("2 scanned"))
            see(hasText("Kept on this phone at", substring = true))
            compose.onNodeWithText("Done: see who is absent").performClick()
            see(hasText("Save Class\u00A04\u00A0A", substring = true) or hasText("Save \u2066Class\u00A04\u00A0A\u2069"))
            see(hasText("Nobody is absent.")) // Omar was scanned at the gate
            compose.onNode(hasText("Save \u2066Class\u00A04\u00A0A\u2069")).performClick()
            see(hasText("Saved on this phone", substring = true) or hasText("Saved"))

            cable = Cable(3001, 3000)
            compose.onNodeWithContentDescription("Back").performClick()
            see(hasText("Just scanned"))
            compose.onNodeWithContentDescription("Back").performClick()
            see(hasText("Manage school"))
            compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED).moveToState(Lifecycle.State.RESUMED)
            see(hasText("1 of 2 classes have taken", substring = true) or hasText("All classes have taken", substring = true)) // the other test may have marked Class 5
            val day = admin("/attendance/review?sectionId=$classFour&date=$today")
            assertTrue(day, """"saved":true""" in day && """"unscanned":[]""" in day && Regex(""""source":"qr"""").findAll(day).count() == 3)
        } finally {
            camera = real
        }
    }

    /** What the phone reads ahead has to be what the screens ask for, word for word: only the real app and the real server can tell. */
    @Test fun `without internet the exams and the diary open for classes never opened before, also for one made just now`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        signIn("admin", "Manage school")
        val ahead = System.nanoTime() + TimeUnit.SECONDS.toNanos(40) // one question a second
        compose.waitUntil(60_000) { compose.onAllNodes(isRoot()).fetchSemanticsNodes(); Thread.sleep(50); System.nanoTime() > ahead }
        cable!!.cut()

        fun choose(room: String) {
            see(hasContentDescription("Choose", substring = true) or hasText(room))
            if (compose.onAllNodesWithText(room).fetchSemanticsNodes().isEmpty()) compose.onNode(hasContentDescription("Choose", substring = true)).performClick()
            see(hasText(room))
            compose.onAllNodesWithText(room).onLast().performClick()
        }
        tab("Exams")
        choose("\u2066Class\u00A04\u00A0A\u2069")
        see(hasText("Total marks for each subject"))
        compose.onNodeWithText("Total marks for each subject").performScrollTo().performClick()
        see(hasText("all sections", substring = true) and hasText("Class 4", substring = true))
        see(hasText("Science"))
        compose.onNodeWithContentDescription("Back").performClick()

        tab("Home")
        see(hasText("Manage school"))
        compose.onNodeWithText("Classes").performScrollTo().performClick()
        see(hasText("Add a class"))
        compose.onNodeWithText("Add a class").performClick()
        compose.onNode(hasText("Class name") and hasSetTextAction()).performTextInput("Class 7")
        compose.onNodeWithText("Save").performClick()
        see(hasContentDescription("Add a section to Class 7"))
        compose.onNodeWithContentDescription("Back").performClick()
        tab("Exams")
        choose("\u2066Class\u00A07\u00A0A\u2069")
        see(hasText("This class has no students yet."))
        compose.onNodeWithText("Total marks for each subject").performScrollTo().performClick()
        see(hasText("all sections", substring = true) and hasText("Class 7", substring = true))
        compose.onNodeWithContentDescription("Back").performClick()
        tab("Home")
        see(hasText("Manage school"))
        compose.onNodeWithText("Diary").performScrollTo().performClick()
        choose("\u2066Class\u00A07\u00A0A\u2069")
        compose.onNode(hasText("Open ", substring = true)).performClick()
        see(hasText("This class has no subjects yet.", substring = true))
        compose.onNodeWithContentDescription("Back").performClick()

        tab("Students")
        see(hasText("Add students"))
        compose.onNodeWithText("Add students").performClick()
        compose.onNodeWithText("Add one student").performClick()
        see(hasText("Student name"))
        addStudent("Zara Malik", "3520277777771", "Class\u00A07\u00A0A")
        compose.waitUntilDoesNotExist(hasText("Save student"), WAIT)
        tab("Exams")
        choose("\u2066Class\u00A07\u00A0A\u2069")
        see(hasText("This class has no subjects yet.")) // and no longer that it has no students
    }

    @Test fun `the admin sets up a class and a teacher, who can then sign in`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        signIn("admin", "Manage school")
        compose.onNodeWithText("Classes").performClick()
        see(hasText("Class 5"))
        compose.onNodeWithText("Add a class").performClick()
        compose.onNode(hasText("Class name") and hasSetTextAction()).performTextInput("Class 9")
        compose.onNodeWithText("Save").performClick()
        see(hasContentDescription("Add a section to Class 9"))
        compose.onNodeWithContentDescription("Add a section to Class 9").performScrollTo().performClick()
        compose.onNodeWithText("Save").performClick() // B is filled in
        compose.waitUntilDoesNotExist(hasText("Section name"), WAIT)
        // The same name once more is refused, in words.
        compose.onNodeWithText("Add a class").performClick()
        compose.onNode(hasText("Class name") and hasSetTextAction()).performTextInput("Class 9")
        compose.onNodeWithText("Save").performClick()
        see(hasText("There is already a class with this name."))
        compose.onNodeWithText("Cancel").performClick()

        compose.onNodeWithText("Subjects of each class").performScrollTo().performClick()
        see(hasContentDescription("Choose a class", substring = true))
        compose.onNodeWithContentDescription("Choose a class", substring = true).performClick()
        compose.onNodeWithText("Class 9").performClick()
        see(hasText("Tick what Class 9 studies."))
        compose.onAllNodes(isToggleable())[0].performClick()
        compose.onNodeWithText("Save subjects").performClick()
        see(hasText("Saved"))
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Add a class"))
        compose.onNodeWithContentDescription("Back").performClick()

        see(hasText("Teachers"))
        compose.onNodeWithText("Teachers").performClick()
        see(hasText("Add a teacher"))
        compose.onNodeWithText("Add a teacher").performClick()
        see(hasText("Teacher's name"))
        compose.onNode(hasText("Teacher's name") and hasSetTextAction()).performTextInput("Bilal Khan")
        compose.onNode(hasText("Email for signing in") and hasSetTextAction()).performTextInput("bilal@demo.test")
        compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput("a-first-password")
        compose.onNodeWithText("Add teacher").performClick()
        see(hasText("Give a class"))
        compose.onNodeWithText("Give a class").performClick()
        compose.onNodeWithText("Class\u00A09\u00A0B", substring = true).performClick()
        compose.onNode(hasText("Give ", substring = true) and hasText("9", substring = true)).performClick()
        compose.waitUntilDoesNotExist(hasText("Which subject?"), WAIT)
        see(hasText("All subjects"))
        compose.onNodeWithText("Set a new password").performScrollTo().performClick()
        compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput("a-second-password")
        compose.onNodeWithText("Save").performClick()
        compose.waitUntilDoesNotExist(hasText("Password") and hasSetTextAction(), WAIT)
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Bilal Khan"))
        compose.onNodeWithContentDescription("Back").performClick()

        see(hasText("Settings"))
        compose.onNodeWithText("Settings").performClick()
        see(hasText("Late after", substring = true))
        compose.onNodeWithText("Activity log").performScrollTo().performClick()
        see(hasText("Gave a teacher a new password", substring = true))
        see(hasText("Added a class", substring = true))
        see(hasText("Bilal Khan", substring = true) and hasText("Class 9 B", substring = true))
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Sign out"))
        compose.onNodeWithText("Sign out").performScrollTo().performClick()

        signIn("bilal", "Scan student cards", "a-second-password")
        tab("Students")
        see(hasText("Class\u00A09\u00A0B", substring = true))
        tab("Home")
        see(hasContentDescription("Sign out"))
        compose.onNodeWithContentDescription("Sign out").performClick()

        // A teacher is shown less of a student than the admin, and must still be able to open the page.
        signIn("teacher", "Attendance today")
        tab("Students")
        see(hasText("Bilal Ahmed", substring = true))
        compose.onNodeWithText("Bilal Ahmed", substring = true).performClick()
        see(hasText("****", substring = true))
        for (hidden in listOf("Father's CNIC", "Edit student", "Student card")) compose.onNodeWithText(hidden).assertDoesNotExist()
    }

    @Test fun `the platform owner adds a school, whose admin signs in with the login shown and sees nothing of the other school`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        fun type(label: String, text: String) = compose.onNode(hasText(label) and hasSetTextAction()).performScrollTo().performTextInput(text)
        fun password(): String {
            val shown = SemanticsMatcher("a password") { n -> n.config.getOrNull(SemanticsProperties.Text)?.any { PASSWORD.matches(it.text) } == true }
            see(shown)
            return compose.onNode(shown).fetchSemanticsNode().config[SemanticsProperties.Text].first { PASSWORD.matches(it.text) }.text
        }
        signIn("owner", "Add a school")
        see(hasText("Demo Public School"))
        compose.onNodeWithText("Add a school").performClick()
        see(hasText("School name") and hasSetTextAction())
        type("School name", "demo public school")
        type("Admin’s name", "Sana Mir")
        type("Email for signing in", "principal@demo.test")
        compose.onNodeWithText("Add school and make login").performClick()
        see(hasText("There is already a school with this name.", substring = true))
        compose.onNode(hasText("School name") and hasSetTextAction()).performScrollTo().performTextReplacement("Hill School")
        compose.onNodeWithText("Add school and make login").performClick()
        val first = password()
        compose.onNodeWithText("Send login").performClick()
        @Suppress("DEPRECATION")
        val sent = shadowOf(ApplicationProvider.getApplicationContext<Application>()).nextStartedActivity.getParcelableExtra<android.content.Intent>(android.content.Intent.EXTRA_INTENT)!!.getStringExtra(android.content.Intent.EXTRA_TEXT)!!
        assertTrue(sent, "Hill School" in sent && "principal@demo.test" in sent && first in sent)
        // The admin forgot it: the new one replaces it.
        see(hasText("New password") and isEnabled()) // the list of admins follows the login
        compose.onNodeWithText("New password").performScrollTo().performClick()
        see(hasText("Make a new password for Sana Mir?"))
        compose.onAllNodesWithText("New password").onLast().performClick()
        compose.waitUntilDoesNotExist(hasText("Make a new password for Sana Mir?"), WAIT)
        val second = password()
        assertFalse(first == second)
        // Or the owner types one.
        val typed = "Blue-river-42"
        see(hasText("New password") and isEnabled())
        compose.onNodeWithText("New password").performScrollTo().performClick()
        see(hasText("Type my own"))
        compose.onNodeWithText("Type my own").performClick()
        compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput(typed)
        compose.onNodeWithText("Save this password").performClick()
        compose.waitUntilDoesNotExist(hasText("Type my own"), WAIT)
        see(hasText(typed))
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Hill School") and hasClickAction())
        compose.onNodeWithText("Hill School").performClick()
        see(hasText("Sana Mir"))
        compose.onNodeWithText(typed).assertDoesNotExist()
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasContentDescription("Sign out"))
        compose.onNodeWithContentDescription("Sign out").performClick()

        signIn("principal", "Set up your school", typed)
        compose.onNodeWithText("Hill School").assertExists()
        val token = signInDirectly("principal", typed)
        for (path in listOf("/students", "/teachers", "/classes", "/notices")) assertTrue(path, "\"total\":0" in call(path, token))
        val ali = Regex("\"id\":\"([^\"]+)").find(call("/students?q=Ali%20Raza", adminToken))!!.groupValues[1]
        assertTrue("\"not_found\"" in call("/students/$ali", token))
        // The owner sees schools, and no student of any.
        val owner = signInDirectly("owner")
        assertTrue("\"forbidden\"" in call("/students", owner))
        assertTrue("\"forbidden\"" in call("/schools", token))
    }

    @Test fun `a class and a teacher set up without internet arrive later, and the teacher signs in`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        signIn("admin", "Manage school")
        // The phone reads the setup ahead after signing in; seeing the pages once makes sure of it here.
        compose.onNodeWithText("Classes").performClick()
        see(hasText("Class 5"))
        compose.onNodeWithText("Subjects of each class").performScrollTo().performClick()
        see(hasContentDescription("Choose a class", substring = true))
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Add a class"))
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Teachers"))
        compose.onNodeWithText("Teachers").performClick()
        see(hasText("Add a teacher"))
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Classes"))

        cable!!.cut()
        compose.onNodeWithText("Classes").performClick()
        see(hasText("Add a class"))
        compose.onNodeWithText("Add a class").performClick()
        compose.onNode(hasText("Class name") and hasSetTextAction()).performTextInput("Class 10")
        compose.onNodeWithText("Save").performClick()
        see(hasContentDescription("Add a section to Class 10"))
        compose.onNodeWithContentDescription("Add a section to Class 10").performScrollTo().performClick()
        compose.onNodeWithText("Save").performClick()
        compose.waitUntilDoesNotExist(hasText("Section name"), WAIT)
        compose.onNodeWithText("Subjects of each class").performScrollTo().performClick()
        see(hasContentDescription("Choose a class", substring = true))
        compose.onNodeWithContentDescription("Choose a class", substring = true).performClick()
        compose.onNodeWithText("Class 10").performClick()
        see(hasText("Tick what Class 10 studies."))
        compose.onAllNodes(isToggleable())[0].performClick()
        compose.onNodeWithText("Save subjects").performClick()
        see(hasText("Saved"))
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Add a class"))
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Teachers"))
        compose.onNodeWithText("Teachers").performClick()
        see(hasText("Add a teacher"))
        compose.onNodeWithText("Add a teacher").performClick()
        see(hasText("Teacher's name"))
        compose.onNode(hasText("Teacher's name") and hasSetTextAction()).performTextInput("Nida Aslam")
        compose.onNode(hasText("Email for signing in") and hasSetTextAction()).performTextInput("nida@demo.test")
        compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput("a-first-password")
        compose.onNodeWithText("Add teacher").performClick()
        see(hasText("Give a class"))
        compose.onNodeWithText("Give a class").performClick()
        compose.onNodeWithText("Class\u00A010\u00A0B", substring = true).performClick()
        compose.onNode(hasText("Give ", substring = true) and hasText("10", substring = true)).performClick()
        compose.waitUntilDoesNotExist(hasText("Which subject?"), WAIT)
        call("/classes?page_size=200", adminToken).let { assertTrue(it, "Class 5" in it && "Class 10" !in it) }

        cable = Cable(3001, 3000)
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Nida Aslam"))
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Manage school"))
        compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED).moveToState(Lifecycle.State.RESUMED) // as when coming back to the app
        compose.waitUntilDoesNotExist(hasText("only on this phone", substring = true), WAIT)
        assertEquals(2, call("/classes?page_size=200", adminToken).split("\"Class 10\"").size)
        compose.onNodeWithText("Settings").performScrollTo().performClick()
        see(hasText("Sign out"))
        compose.onNodeWithText("Sign out").performScrollTo().performClick()
        signIn("nida", "Scan student cards", "a-first-password")
        tab("Students")
        see(hasText("Class\u00A010\u00A0B", substring = true))
    }

    @Test fun `the admin adds a student, changes the number, replaces the card and removes the student`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        fun back() = compose.onNodeWithContentDescription("Back").performClick()
        signIn("admin", "Manage school")
        tab("Students")
        see(hasText("Ali Raza"))
        compose.onNode(hasText("Name or admission number") and hasSetTextAction()).performTextInput("ayesha")
        ShadowLooper.idleMainLooper(1, TimeUnit.SECONDS) // the search waits until the typing stops
        compose.waitUntilDoesNotExist(hasText("Ali Raza"), WAIT)
        see(hasText("Ayesha Noor"))
        compose.onNodeWithContentDescription("Clear").performClick()

        compose.onNodeWithText("Add students").performClick()
        compose.onNodeWithText("Add one student").performClick()
        see(hasText("Student name"))
        addStudent("Hiba Khan", "3520299999991")
        compose.waitUntilDoesNotExist(hasText("Save student"), WAIT)
        see(hasText("Hiba Khan", substring = true))
        compose.onNodeWithText("Hiba Khan", substring = true).performClick()
        see(hasText("0300 7654321", substring = true))
        see(hasText("Yes, ", substring = true))

        compose.onNodeWithText("Edit student").performClick()
        see(hasText("WhatsApp number"))
        compose.onNode(hasText("WhatsApp number") and hasSetTextAction()).performScrollTo().performTextReplacement("0300 7654322")
        compose.onNodeWithText("Save changes").performClick()
        see(hasText("0300 7654322", substring = true))
        see(hasText("Not yet, so nothing is sent")) // another number has not agreed

        compose.onNodeWithText("Student card").performClick()
        see(hasText("Print this card"))
        val id = Regex("\"id\":\"([^\"]+)").find(call("/students?q=Hiba", adminToken))!!.groupValues[1]
        fun version() = Regex("\"qr_version\":(\\d+)").find(call("/students/$id/qr", adminToken))!!.groupValues[1]
        assertEquals("1", version())
        compose.onNodeWithText("Make a new card").performClick()
        compose.onAllNodesWithText("Make a new card").onLast().performClick()
        compose.waitUntilDoesNotExist(hasText("Make a new card?"), WAIT)
        assertEquals("2", version())
        back()

        see(hasText("Edit student"))
        compose.onNodeWithText("Edit student").performClick()
        see(hasText("Remove this student"))
        compose.onNodeWithText("Remove this student").performScrollTo().performClick()
        compose.onAllNodesWithText("Remove this student").onLast().performClick()
        see(hasText("Ali Raza")) // the list again
        compose.waitUntilDoesNotExist(hasText("Hiba Khan"), WAIT)
        assertTrue("\"total\":0" in call("/students?q=Hiba", adminToken))
    }

    /** Fills in the form for a girl in Class 5 A and saves it. */
    private fun addStudent(name: String, cnic: String, room: String = "Class\u00A05\u00A0A") {
        fun type(label: String, text: String) = compose.onNode(hasText(label) and hasSetTextAction()).performScrollTo().performTextInput(text)
        type("Student name", name)
        compose.onNodeWithText("Girl").performClick()
        type("Date of birth", "12042015")
        compose.onNodeWithText("Choose a class").performScrollTo().performClick()
        compose.onNodeWithText(room, substring = true).performClick()
        type("Father's name", "Imran Khan")
        type("Father's CNIC", cnic)
        type("Address", "Multan")
        type("WhatsApp number", "0300 7654321")
        compose.onNodeWithText("Parent agrees to get messages").performScrollTo().performClick()
        compose.onNodeWithText("Save student").performClick()
    }

    @Test fun `a student added without internet has a number and a card at once, and is at the school later`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        signIn("admin", "Manage school")
        tab("Students")
        see(hasText("Ali Raza"))
        fun form() {
            compose.onNodeWithText("Add students").performClick()
            compose.onNodeWithText("Add one student").performClick()
            see(hasText("Student name"))
        }
        // Soon after signing in, the phone has numbers and cards for new students.
        form()
        for (i in 1..10) if (compose.onAllNodes(NUMBER).fetchSemanticsNodes().isEmpty()) {
            compose.onNodeWithContentDescription("Back").performClick()
            see(hasText("Ali Raza"))
            Thread.sleep(500)
            form()
        }
        val number = compose.onNode(NUMBER).fetchSemanticsNode().config[SemanticsProperties.Text].single().text.filter { it.isLetterOrDigit() || it == '-' }.removePrefix("Admissionno")
        cable!!.cut()
        addStudent("Mina Shah", "3520288888881")
        compose.waitUntilDoesNotExist(hasText("Save student"), WAIT)
        see(hasText("8 students"))
        compose.onNode(hasText("Name or admission number") and hasSetTextAction()).performTextInput("mina")
        ShadowLooper.idleMainLooper(1, TimeUnit.SECONDS) // the search waits until the typing stops
        see(hasText("Mina Shah", substring = true))
        compose.onNodeWithText("Mina Shah", substring = true).performClick()
        see(hasText("Not uploaded yet", substring = true))
        compose.onNodeWithText("Student card").performClick()
        see(hasText("Print this card"))
        assertTrue("\"total\":0" in call("/students?q=Mina", adminToken))

        cable = Cable(3001, 3000)
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Edit student"))
        compose.onNodeWithContentDescription("Back").performClick()
        tab("Home")
        compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED).moveToState(Lifecycle.State.RESUMED) // as when coming back to the app
        compose.waitUntilDoesNotExist(hasText("only on this phone", substring = true), WAIT)
        see(hasText("Manage school"))
        assertTrue("\"total\":1" in call("/students?q=Mina", adminToken))
        assertTrue(number, "\"admission_no\":\"$number\"" in call("/students?q=Mina", adminToken))
    }

    @Test fun `what was seen before is shown at once, however long the server takes`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        signIn("admin", "Manage school")
        fun classes() {
            compose.onNodeWithText("Classes").performClick()
            see(hasText("Class 5"))
        }
        classes()
        compose.onNodeWithContentDescription("Back").performClick()
        see(hasText("Manage school"))
        cable!!.stuck = true
        val since = System.nanoTime()
        classes()
        val took = (System.nanoTime() - since) / 1_000_000
        assertTrue("$took ms", took < 3_000) // the app gives the server 4 seconds before it falls back on the phone
    }

    /** The demo server has weeks of attendance; the numbers on the screen are its own. */
    @Test fun `the reports show what the server counted`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        cable = Cable(3001, 3000)
        signIn("teacher", "Attendance today")
        tab("Attendance")
        see(hasText("Attendance history"))
        compose.onNodeWithText("Attendance history").performScrollTo().performClick()
        see(hasText("Not marked") or hasText("5\u00A0A", substring = true) or hasText("weekly holiday", substring = true))
        compose.onNodeWithText("Month").performClick()
        compose.onNodeWithContentDescription("Month before").performClick() // the last full weeks may lie in it
        compose.onNodeWithContentDescription("Next month").performClick()
        val month = SchoolTime.today().toString().take(7)
        val ali = Regex("\"name\":\"Ali Raza\".*?\"absent\":(\\d+),\"late\":(\\d+),\"leave\":(\\d+)").find(call("/attendance/monthly?sectionId=$section&month=$month"))!!.groupValues
        see(hasContentDescription("Absent ${ali[1]}, Late ${ali[2]}, Leave ${ali[3]}", substring = true) and hasContentDescription("Ali Raza", substring = true) or hasText("No attendance was saved in this month."))
        compose.onNodeWithText("Student").performClick()
        see(hasText("Choose a student"))
        see(hasText("Hamza Khan"))
        compose.onNodeWithText("Hamza Khan").performClick()
        see(hasText("See the whole school year"))
        compose.onNodeWithText("See the whole school year").performClick()
        see(hasText("This school year so far"))
        val id = Regex("\"id\":\"([^\"]+)").find(call("/students?q=Hamza"))!!.groupValues[1]
        val absent = Regex("\"absent\":(\\d+)").find(call("/attendance/student/$id"))!!.groupValues[1]
        see(hasText("Absent") and hasText(absent)) // read together
    }

    /** Class 5 A lacks the Maths marks of five children in Term 1. */
    @Test fun `a teacher enters marks, also after a break in the connection, and the admin locks and unlocks them`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        fun back() = compose.onNodeWithContentDescription("Back").performClick()
        fun type(keys: String) = keys.forEach { if (it == '.') compose.onNodeWithContentDescription("Decimal point").performClick() else compose.onAllNodesWithText("$it").onLast().performClick() }
        fun marks() = call("/exams/marks?sectionId=$section&term=1")
        val maths = Regex("\"class_subject_id\":\"([^\"]+)\",\"name\":\"Maths\"").find(marks())!!.groupValues[1]
        fun saved(what: String) = Regex("\\{[^{}]*$maths[^{}]*\\}").findAll(marks()).count { what in it.value }
        cable = Cable(3001, 3000)
        signIn("teacher", "Attendance today")
        tab("Marks")
        see(hasText("5 marks left before results are ready."))
        compose.onNodeWithText("Maths").performClick()
        see(hasText("2 of 7 done"))
        type("42")
        type("55")
        see(hasText("The most is", substring = true))
        compose.onNodeWithText("Save").performClick() // stays, and saves nothing
        repeat(2) { compose.onNodeWithContentDescription("Delete last digit").performClick() }
        type("38.5")
        compose.onNodeWithText("Save").performClick()
        see(hasText("Saved"))
        assertEquals(1, saved("\"obtained\":\"38.50\""))
        cable!!.cut()
        type("15")
        see(hasText("5 of 7 done"))
        see(hasText("1 kept on this phone"))
        assertEquals(0, saved("\"obtained\":\"15.00\""))
        cable = Cable(3001, 3000) // the next mark takes it along
        compose.onNodeWithText("Absent").performClick()
        see(hasText("6 of 7 done"))
        type("5")
        back() // the mark in the open box still goes along
        see(hasText("All marks are in. The results are ready."))
        assertEquals(1, saved("\"obtained\":\"15.00\""))
        assertEquals(1, saved("\"is_absent\":true"))
        assertEquals(1, saved("\"obtained\":\"5.00\""))
        compose.onNodeWithText("Total marks for each subject").assertDoesNotExist()
        compose.onNodeWithText("See class results").performClick()
        see(hasText("Marks are open.", substring = true))
        compose.onNodeWithText("Lock marks").assertDoesNotExist()
        back()
        see(hasText("See class results"))
        tab("Home")
        see(hasContentDescription("Sign out"))
        compose.onNodeWithContentDescription("Sign out").performClick()

        signIn("admin", "Manage school")
        tab("Exams")
        see(hasText("Class\u00A05\u00A0A", substring = true) and hasClickAction())
        compose.onNodeWithText("Class\u00A05\u00A0A", substring = true).performClick()
        if (compose.onAllNodesWithText("Open", substring = true).fetchSemanticsNodes().isNotEmpty()) compose.onNodeWithText("Open", substring = true).performClick()
        see(hasText("All marks are in. The results are ready."))
        compose.onNodeWithText("See class results").performClick()
        see(hasText("Lock marks"))
        compose.onNodeWithText("Lock marks").performClick()
        compose.onAllNodesWithText("Lock marks").onLast().performClick()
        see(hasText("Marks are locked since", substring = true))
        assertTrue("\"locked\":true" in marks())
        see(hasText("Unlock marks"))
        compose.onNodeWithText("Unlock marks").performClick()
        compose.onNode(hasText("Reason") and hasSetTextAction()).performTextInput("Wrong mark in Maths")
        compose.onAllNodesWithText("Unlock marks").onLast().performClick()
        see(hasText("Marks are open.", substring = true))
        assertTrue("\"locked\":false" in marks())
        assertTrue("Wrong mark in Maths" in call("/audit-logs?entity=result_publication", adminToken))

        // One child, whose percentage is the server's own.
        val ali = Regex("\"id\":\"([^\"]+)").find(call("/students?q=Ali%20Raza", adminToken))!!.groupValues[1]
        compose.onNode(hasContentDescription("Ali Raza", substring = true)).performClick()
        see(hasText("See the PDF"))
        val percentage = Regex("\"rank\"|\"total_obtained\":\"[^\"]+\",\"percentage\":\"([^\"]+)").find(call("/results/student/$ali?term=1", adminToken))!!.groupValues[1]
        see(hasText("$percentage%", substring = true))
        compose.onNodeWithText("Term 3").performClick()
        see(hasText("Still missing", substring = true))
    }

    @Test fun `results are locked and sent and a notice is written and sent without internet, and each parent gets them once`() {
        assumeNotNull(System.getenv("DEMO_API_URL"))
        fun back() = compose.onNodeWithContentDescription("Back").performClick()
        fun batches() = call("/messages/batches?page_size=200", adminToken)
        val classFourA = hasText("Class\u00A04\u00A0A", substring = true) and hasClickAction()
        cable = Cable(3001, 3000)
        signIn("admin", "Manage school")
        // What the phone reads ahead after signing in is seen here once, so that the test need not wait for it.
        tab("Students")
        see(hasText("Ali Raza"))
        Thread.sleep(6_000)
        tab("Exams")
        see(classFourA)
        compose.onNode(classFourA).performClick()
        if (compose.onAllNodesWithText("Open", substring = true).fetchSemanticsNodes().isNotEmpty()) compose.onNodeWithText("Open", substring = true).performClick()
        see(hasText("See class results"))
        compose.onNodeWithText("See class results").performClick()
        see(hasText("Lock marks"))
        back()
        tab("Messages")
        see(hasText("Messages to parents"))
        assertTrue(batches(), "\"total\":0" in batches())

        cable!!.cut()
        tab("Exams")
        see(hasText("See class results"))
        compose.onNodeWithText("See class results").performClick()
        see(hasText("Lock marks"))
        compose.onNodeWithText("Lock marks").performClick()
        compose.onAllNodesWithText("Lock marks").onLast().performClick()
        see(hasText("These results will be locked when this phone has internet."))
        see(hasText("Send result cards on WhatsApp") and isEnabled())
        compose.onNodeWithText("Send result cards on WhatsApp").performClick()
        see(hasText("Without internet these numbers are from this phone", substring = true))
        compose.onNode(hasText("Next: ", substring = true) and hasClickAction()).performClick()
        see(hasText("Check before sending"))
        val send = hasText("Send 3 result cards") and isEnabled() // a moment later, so that a second tap on "Next" does not send
        see(send)
        compose.onNode(send).performClick()
        see(hasText("Goes out when the phone is online"))
        back()

        tab("Messages")
        see(hasText("To the whole school, a class or one parent"))
        compose.onNodeWithText("To the whole school, a class or one parent").performClick()
        see(hasText("Title") and hasSetTextAction())
        compose.onNode(hasText("Title") and hasSetTextAction()).performTextInput("Winter holidays")
        compose.onNode(hasContentDescription("Notice in English") and hasSetTextAction()).performTextInput("The school is closed from Monday.")
        compose.onNodeWithText("Next: choose who gets it").performClick()
        see(hasText("All parents"))
        compose.onNodeWithText("All parents").performClick()
        see(hasText("Send to ", substring = true) and isEnabled() and hasClickAction())
        compose.onNode(hasText("Send to ", substring = true) and hasClickAction()).performClick()
        compose.onNodeWithText("Yes, send to", substring = true).performClick()
        see(hasText("Notice to parents: \u2068Winter holidays\u2069"))
        assertTrue("\"total\":0" in batches())

        cable = Cable(3001, 3000)
        back()
        see(hasText("Manage school"))
        compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED).moveToState(Lifecycle.State.RESUMED) // as when coming back to the app
        compose.waitUntilDoesNotExist(hasText("only on this phone", substring = true), WAIT)
        compose.waitUntil(WAIT) { "\"total\":2" in batches() }
        assertTrue(call("/exams/marks?sectionId=$classFour&term=1", adminToken).contains("\"locked\":true"))
        assertEquals(1, Regex("Winter holidays").findAll(call("/notices", adminToken)).count())
        // Nobody is left to send to: neither the results nor the notice go out twice.
        val year = Regex("\"id\":\"([^\"]+)").find(call("/sessions", adminToken))!!.groupValues[1]
        val body = """{"session_id":"$year","section_id":"$classFour","term_no":1}""".toRequestBody("application/json".toMediaType())
        val left = http.newCall(Request.Builder().url(System.getenv("DEMO_API_URL")!! + "messages/results/preview").header("Authorization", "Bearer $adminToken").post(body).build()).execute().use { it.body!!.string() }
        assertTrue(left, "\"selectable\":0" in left && "already_sent" in left)
    }

    private var cable: Cable? = null
    @After fun unplug() { cable?.cut() }

    private fun see(what: SemanticsMatcher) = try {
        compose.waitUntilAtLeastOneExists(what, WAIT)
    } catch (e: ComposeTimeoutException) {
        throw AssertionError("Not on the screen: ${what.description}\n" + compose.onAllNodes(isRoot()).printToString(Int.MAX_VALUE), e)
    }

    private fun tab(name: String) {
        val tab = hasText(name) and SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)
        see(tab)
        compose.onNode(tab).performClick()
    }

    private fun signIn(who: String, landing: String, password: String = "demo-password") {
        see(hasText("Email") and hasSetTextAction())
        compose.onNode(hasText("Email") and hasSetTextAction()).performTextInput("$who@demo.test")
        compose.onNode(hasText("Password") and hasSetTextAction()).performTextInput(password)
        compose.onNodeWithText("Sign in").performClick()
        see(hasText(landing))
    }

    /** What the server itself says, asked directly as the teacher. */
    private val http = OkHttpClient()
    private val token by lazy { signInDirectly("teacher") }
    private val adminToken by lazy { signInDirectly("admin") }
    private fun signInDirectly(who: String, password: String = "demo-password"): String {
        val body = """{"email":"$who@demo.test","password":"$password"}""".toRequestBody("application/json".toMediaType())
        return http.newCall(Request.Builder().url(System.getenv("DEMO_API_URL")!! + "auth/login").post(body).build()).execute().use { Regex("\"access_token\":\"([^\"]+)").find(it.body!!.string())!!.groupValues[1] }
    }
    private fun call(path: String, token: String = this.token) = http.newCall(Request.Builder().url(System.getenv("DEMO_API_URL")!!.trimEnd('/') + path).header("Authorization", "Bearer $token").build()).execute().use { it.body!!.string() }
    private fun status() = call("/attendance/status")
    private val classFour by lazy { Regex("\"section_id\":\"([^\"]+)\",\"class_name\":\"Class 4\"").find(call("/attendance/status", adminToken))!!.groupValues[1] }
    private val section by lazy { Regex("\"section_id\":\"([^\"]+)").find(status())!!.groupValues[1] }

    companion object {
        private const val WAIT = 15_000L
        private val PASSWORD = Regex("[A-Z][a-z2-9]{3}-[a-z2-9]{4}-[a-z2-9]{4}")
        private val NUMBER = hasText("Admission no. ", substring = true)

        /** [jobs], and a network: Robolectric's own one says that it does not lead to the internet. */
        fun phone() {
            val context = ApplicationProvider.getApplicationContext<Application>()
            WorkManagerTestInitHelper.initializeTestWorkManager(context)
            val network = context.getSystemService(ConnectivityManager::class.java)
            shadowOf(network).setNetworkCapabilities(network.activeNetwork, ShadowNetworkCapabilities.newInstance().also { shadowOf(it).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) })
        }

        /** Robolectric has no Android Keystore. This one keeps the keys in memory. */
        @JvmStatic @BeforeClass fun keystore() {
            Security.removeProvider("AndroidKeyStore")
            Security.addProvider(object : Provider("AndroidKeyStore", 1.0, "for tests") {
                init {
                    put("KeyStore.AndroidKeyStore", MemoryKeyStore::class.java.name)
                    put("KeyGenerator.AES", MemoryKeyGenerator::class.java.name)
                }
            })
        }
        internal val keys = mutableMapOf<String, SecretKey>()
    }
}

/** Passes a port on to the server until it is cut. */
class Cable(from: Int, private val to: Int) {
    private val server = ServerSocket(from)
    private val open = CopyOnWriteArrayList<Socket>()

    /** As with a server that is asleep: the connection is there and no answer comes. */
    @Volatile var stuck = false

    init {
        thread(isDaemon = true) {
            while (!server.isClosed) {
                val a = try { server.accept() } catch (_: IOException) { break }
                val b = Socket("localhost", to)
                open += listOf(a, b)
                pass(a, b)
                pass(b, a)
            }
        }
    }

    private fun pass(a: Socket, b: Socket) = thread(isDaemon = true) {
        try {
            val bytes = ByteArray(8192)
            while (true) {
                val n = a.getInputStream().read(bytes)
                if (n < 0) break
                while (stuck && !server.isClosed) Thread.sleep(20)
                b.getOutputStream().write(bytes, 0, n)
            }
        } catch (_: IOException) { } finally { a.close(); b.close() }
    }

    fun cut() {
        server.close()
        open.forEach { it.close() }
    }
}

class MemoryKeyGenerator : KeyGeneratorSpi() {
    private var alias = ""
    override fun engineInit(random: SecureRandom?) = Unit
    override fun engineInit(size: Int, random: SecureRandom?) = Unit
    override fun engineInit(spec: AlgorithmParameterSpec, random: SecureRandom?) { alias = (spec as android.security.keystore.KeyGenParameterSpec).keystoreAlias }
    override fun engineGenerateKey(): SecretKey = KeyGenerator.getInstance("AES", "SunJCE").apply { init(256) }.generateKey().also { DemoAppTest.keys[alias] = it }
}

class MemoryKeyStore : KeyStoreSpi() {
    override fun engineGetKey(alias: String, password: CharArray?): Key? = DemoAppTest.keys[alias]
    override fun engineContainsAlias(alias: String) = alias in DemoAppTest.keys
    override fun engineIsKeyEntry(alias: String) = alias in DemoAppTest.keys
    override fun engineAliases(): Enumeration<String> = Collections.enumeration(DemoAppTest.keys.keys)
    override fun engineSize() = DemoAppTest.keys.size
    override fun engineDeleteEntry(alias: String) { DemoAppTest.keys.remove(alias) }
    override fun engineLoad(stream: InputStream?, password: CharArray?) = Unit
    override fun engineGetCertificateChain(alias: String): Array<Certificate>? = null
    override fun engineGetCertificate(alias: String): Certificate? = null
    override fun engineGetCreationDate(alias: String): Date? = null
    override fun engineSetKeyEntry(alias: String, key: Key, password: CharArray?, chain: Array<out Certificate>?) = Unit
    override fun engineSetKeyEntry(alias: String, key: ByteArray, chain: Array<out Certificate>?) = Unit
    override fun engineSetCertificateEntry(alias: String, cert: Certificate) = Unit
    override fun engineIsCertificateEntry(alias: String) = false
    override fun engineGetCertificateAlias(cert: Certificate): String? = null
    override fun engineStore(stream: OutputStream?, password: CharArray?) = Unit
}
