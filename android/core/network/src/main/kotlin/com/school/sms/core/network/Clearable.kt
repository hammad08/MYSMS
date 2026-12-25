package com.school.sms.core.network

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.nullable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

/**
 * An optional field of a request that may also be emptied. Leave the property null to not send it (the server keeps what it
 * has), `Clearable(x)` to set it, `Clearable(null)` to clear it.
 */
@Serializable(with = ClearableSerializer::class)
data class Clearable<T>(val value: T?)

internal class ClearableSerializer<T>(private val inner: KSerializer<T>) : KSerializer<Clearable<T>> {
    /** Nullable, so that a null in a text kept on the phone is read as "cleared" again and not as left out. */
    @OptIn(ExperimentalSerializationApi::class)
    override val descriptor: SerialDescriptor = inner.descriptor.nullable

    override fun serialize(encoder: Encoder, value: Clearable<T>) {
        val v = value.value
        if (v == null) {
            @OptIn(ExperimentalSerializationApi::class)
            encoder.encodeNull()
        } else {
            encoder.encodeSerializableValue(inner, v)
        }
    }

    override fun deserialize(decoder: Decoder): Clearable<T> {
        @OptIn(ExperimentalSerializationApi::class)
        return if (decoder.decodeNotNullMark()) Clearable(decoder.decodeSerializableValue(inner)) else Clearable(decoder.decodeNull())
    }
}
