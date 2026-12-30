package com.school.sms.core.network

import com.school.sms.core.network.api.Me

/** False until WhatsApp is connected, also when the server is too old to say: what sends to parents is then shown as coming soon. */
val Me.isSendingOn get() = sendingOn == true
