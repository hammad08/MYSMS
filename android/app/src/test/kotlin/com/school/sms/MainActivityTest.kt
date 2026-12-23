package com.school.sms

import android.content.res.Configuration
import android.print.PrintManager
import android.view.View
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.school.sms.core.ui.AppLanguage
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** What Android hands to the app's one activity, in both languages. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MainActivityTest {
    @Before fun start() {
        DemoAppTest.keystore()
        WorkManagerTestInitHelper.initializeTestWorkManager(ApplicationProvider.getApplicationContext())
    }

    @After fun english() = AppLanguage.choose(ApplicationProvider.getApplicationContext(), AppLanguage.ENGLISH)

    private fun open(language: String, check: (MainActivity) -> Unit) {
        AppLanguage.choose(ApplicationProvider.getApplicationContext(), language)
        ActivityScenario.launch(MainActivity::class.java).use { it.moveToState(Lifecycle.State.RESUMED).onActivity(check) }
    }

    /**
     * Android prints only for an activity, which it finds through the context that it made for that activity. A copy of that
     * context with another language belongs to nobody, and closed the app at "Print this card". Robolectric puts the application
     * where a phone has the activity and does not print, so only an emulator or a phone shows the print screen itself.
     */
    @Test fun `the print service sees the owner of the activity's context, in both languages`() {
        val seen = PrintManager::class.java.getDeclaredField("mContext").apply { isAccessible = true }
        for (language in listOf(AppLanguage.ENGLISH, AppLanguage.URDU)) open(language) { assertSame(it.application, seen.get(it.getSystemService(PrintManager::class.java))) }
    }

    @Test fun `texts and direction follow the language, the size of the letters follows the phone`() {
        open(AppLanguage.URDU) {
            assertEquals("ur", it.resources.configuration.locales[0].language)
            assertEquals(View.LAYOUT_DIRECTION_RTL, it.resources.configuration.layoutDirection)
        }
        open(AppLanguage.ENGLISH) { assertEquals(View.LAYOUT_DIRECTION_LTR, it.resources.configuration.layoutDirection) }
    }

    @Test
    @Config(fontScale = 1.3f)
    fun `large letters stay large`() = open(AppLanguage.URDU) { assertEquals(1.3f, it.resources.configuration.fontScale) }

    /** Turning the phone must not start the screen again: a half-filled form would be empty. */
    @Test fun `turning the phone keeps the screen, its contents and the language`() {
        AppLanguage.choose(ApplicationProvider.getApplicationContext(), AppLanguage.URDU)
        Robolectric.buildActivity(MainActivity::class.java).setup().use { phone ->
            val before = phone.get()
            phone.configurationChange(Configuration(before.resources.configuration).apply {
                orientation = Configuration.ORIENTATION_LANDSCAPE
                screenWidthDp = 844; screenHeightDp = 390; fontScale = 1.3f
            })
            assertSame(before, phone.get())
            val now = before.resources.configuration
            assertEquals(Configuration.ORIENTATION_LANDSCAPE to 1.3f, now.orientation to now.fontScale)
            assertEquals("ur" to View.LAYOUT_DIRECTION_RTL, now.locales[0].language to now.layoutDirection)
        }
    }
}
