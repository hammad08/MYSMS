package com.school.sms.core.network

import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Request
import retrofit2.Retrofit
import java.io.IOException
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Proxy
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.Continuation
import kotlin.coroutines.CoroutineContext

/** In a coroutine, and then on its requests: only what is saved on the phone may answer. */
internal object OnlySaved : AbstractCoroutineContextElement(Key) {
    object Key : CoroutineContext.Key<OnlySaved>
}

/**
 * Runs [work] with the answers that are saved on the phone and never asks the server, so a screen can show something at once. Null when
 * a part of it is not on the phone. The screen then asks the server as always and shows what has changed.
 */
suspend fun <T : Any> fromPhone(work: suspend () -> T): T? = withContext(OnlySaved) { (apiCall(work) as? ApiResult.Success)?.value }

internal class NotOnPhone : IOException("Not on this phone")

/** Only while a function of an API is being called: Retrofit makes the request then, on the same thread, but does not tell for which coroutine. */
private val asking = ThreadLocal<OnlySaved?>()

internal class MarkingCalls(private val calls: Call.Factory) : Call.Factory {
    override fun newCall(request: Request): Call = calls.newCall(asking.get()?.let { request.newBuilder().tag(OnlySaved::class.java, it).build() } ?: request)
}

/** The API [T] of this server, whose calls inside [fromPhone] are answered from the phone. */
inline fun <reified T : Any> Retrofit.api(): T = api(T::class.java)

fun <T : Any> Retrofit.api(type: Class<T>): T {
    val real = create(type)
    val marking = Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { _, method, args ->
        val before = asking.get()
        asking.set((args?.lastOrNull() as? Continuation<*>)?.context?.get(OnlySaved.Key))
        try {
            method.invoke(real, *args.orEmpty())
        } catch (e: InvocationTargetException) {
            throw e.targetException
        } finally {
            asking.set(before)
        }
    }
    return type.cast(marking)!!
}
