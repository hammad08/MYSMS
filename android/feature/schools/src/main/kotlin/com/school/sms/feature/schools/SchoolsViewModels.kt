package com.school.sms.feature.schools

import androidx.lifecycle.SavedStateHandle
import com.school.sms.core.network.ApiFailure
import com.school.sms.core.network.PAGE
import com.school.sms.core.network.all
import com.school.sms.core.network.api.AdminCreate
import com.school.sms.core.network.api.AdminUpdate
import com.school.sms.core.network.api.Language
import com.school.sms.core.network.api.School
import com.school.sms.core.network.api.SchoolCreate
import com.school.sms.core.network.api.SchoolsApi
import com.school.sms.core.network.api.StaffUser
import com.school.sms.core.ui.page.PageViewModel
import com.school.sms.core.ui.page.textFor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.security.SecureRandom
import java.util.Random
import javax.inject.Inject

/** All of this needs the server: nothing about the schools is kept on the owner's phone. */
@HiltViewModel
class SchoolsViewModel @Inject constructor(private val api: SchoolsApi) : PageViewModel<List<School>>() {
    override val phoneFirst get() = false
    override suspend fun fetch() = all({ api.listSchools(it, PAGE) }, { it.data }, { it.pagination })
}

/** [school] is null while a new one is being added. */
data class SchoolData(val school: School?, val admins: List<StaffUser> = emptyList())

/** What an admin needs to sign in. The password is only here: the server never tells it again. */
data class NewLogin(val school: String, val name: String, val email: String, val password: String) {
    override fun toString() = "NewLogin(hidden)"
}

@HiltViewModel
class SchoolViewModel @Inject constructor(private val saved: SavedStateHandle, private val api: SchoolsApi) : PageViewModel<SchoolData>() {
    override val phoneFirst get() = false

    private val id get() = saved.get<String>(ID).takeIf { it != NEW }

    private val _login = MutableStateFlow<NewLogin?>(null)

    /** The login made last on this screen. Gone when the screen is left. */
    val login: StateFlow<NewLogin?> = _login.asStateFlow()

    override suspend fun fetch(): SchoolData {
        val id = id ?: return SchoolData(null)
        return coroutineScope {
            val school = async { api.getSchool(id) }
            SchoolData(school.await(), all({ api.listSchoolAdmins(id, it, PAGE) }, { it.data }, { it.pagination }))
        }
    }

    /** Stays on the screen afterwards and shows the login. */
    fun create(school: String, language: Language, name: String, email: String) = change(::refused, {}) {
        val login = NewLogin(school.trim(), name.trim(), email.trim(), newPassword())
        val made = api.createSchool(SchoolCreate(login.school, language, AdminCreate(login.name, login.email, preferredLanguage = language, temporaryPassword = login.password)))
        saved[ID] = made.id
        _login.value = login
    }

    fun addAdmin(name: String, email: String, then: () -> Unit) = change(::refused, then) {
        val login = NewLogin(state.value.data!!.school!!.name, name.trim(), email.trim(), newPassword())
        api.createSchoolAdmin(id!!, AdminCreate(login.name, login.email, temporaryPassword = login.password))
        _login.value = login
    }

    /** [typed] by the owner, or null when the app makes one. */
    fun newPassword(admin: StaffUser, typed: String?, then: () -> Unit) = change({ if (it.status == 422) R.string.schools_password_weak else refused(it) }, then) {
        val login = NewLogin(state.value.data!!.school!!.name, admin.name, admin.email.orEmpty(), typed ?: newPassword())
        api.updateSchoolAdmin(id!!, admin.id, AdminUpdate(login.password))
        _login.value = login
    }

    private fun refused(e: ApiFailure.Refused) = when {
        e.status == 409 && e.fields.any { it.field == "name" } -> R.string.schools_name_taken
        e.status == 409 -> R.string.schools_email_taken
        e.status == 422 -> R.string.schools_invalid
        else -> textFor(e)
    }

    companion object {
        const val ID = "schoolId"
        const val NEW = "new"
    }
}

/** Without letters and digits that look alike, because it may be read out or copied by hand. */
private const val LETTERS = "abcdefghjkmnpqrstuvwxyz"
private const val DIGITS = "23456789"

/** Such as "Kmp7-xr4t-9wqz": easy to type on a phone, and far too many to guess (more than 10^16). */
internal fun newPassword(random: Random = SecureRandom()): String {
    fun one(from: String) = from[random.nextInt(from.length)]
    while (true) {
        val text = one(LETTERS).uppercase() + String(CharArray(11) { one(LETTERS + DIGITS) })
        // Some sign-in services insist on a digit and a small letter.
        if (text.any { it.isDigit() } && text.any { it.isLowerCase() }) return text.chunked(4).joinToString("-")
    }
}
