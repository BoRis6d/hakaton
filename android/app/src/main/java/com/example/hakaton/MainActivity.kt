package com.example.hakaton

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Looper
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.core.content.FileProvider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.example.hakaton.ui.theme.HakatonTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Locale
import java.util.UUID

private val Forest = Color(0xFF102E35)
private val Panel = Color(0xFF183F42)
private val Lime = Color(0xFFA4DDC6)
private val Mint = Color(0xFF72C6AA)

class MainActivity : ComponentActivity() {
    private val uploadMutex = Mutex()
    private var locationListener: LocationListener? = null
    private var latestLocation: Location? = null
    private val sessionId: String by lazy {
        val preferences = getSharedPreferences("georescate-mobile", Context.MODE_PRIVATE)
        preferences.getString("session-id", null) ?: UUID.randomUUID().toString().also {
            preferences.edit().putString("session-id", it).apply()
        }
    }

    private var sharing by mutableStateOf(false)
    private var recording by mutableStateOf(false)
    private var photoBusy by mutableStateOf(false)
    private var photoStatus by mutableStateOf("Las fotos se ubican en el mapa con el GPS actual.")
    private var status by mutableStateOf("Configura el servidor y comparte tu ubicación.")
    private var coordinates by mutableStateOf("Esperando señal GPS")
    private var accuracyText by mutableStateOf("La ruta solo se guarda cuando la marcas.")
    private var activeServer = ""
    private var activeName = "Brigadista"
    private var sharingEpoch = 0
    private var pendingPhotoUri: Uri? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            var serverUrl by rememberSaveable { mutableStateOf("http://10.10.2.123:4174") }
            var userName by rememberSaveable { mutableStateOf("Brigadista") }
            val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
                uri?.let(::uploadPhoto)
            }
            val cameraCapture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
                val uri = pendingPhotoUri
                pendingPhotoUri = null
                if (saved && uri != null) uploadPhoto(uri)
                else photoStatus = "No se tomó ninguna foto."
            }
            val permissionRequest = rememberLauncherForActivityResult(
                ActivityResultContracts.RequestMultiplePermissions()
            ) { grants ->
                if (grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
                    grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
                ) {
                    startSharing(serverUrl, userName)
                } else {
                    status = "Permite el acceso a la ubicación para compartir tu posición."
                }
            }

            HakatonTheme {
                Scaffold(containerColor = Forest) { insets ->
                    TrackerScreen(
                        serverUrl = serverUrl,
                        onServerUrlChange = { serverUrl = it },
                        userName = userName,
                        onUserNameChange = { userName = it },
                        sharing = sharing,
                        recording = recording,
                        status = status,
                        coordinates = coordinates,
                        accuracyText = accuracyText,
                        photoStatus = photoStatus,
                        photoBusy = photoBusy,
                        onShare = {
                            val hasFine = ContextCompat.checkSelfPermission(
                                this, Manifest.permission.ACCESS_FINE_LOCATION
                            ) == PackageManager.PERMISSION_GRANTED
                            val hasCoarse = ContextCompat.checkSelfPermission(
                                this, Manifest.permission.ACCESS_COARSE_LOCATION
                            ) == PackageManager.PERMISSION_GRANTED
                            if (hasFine || hasCoarse) startSharing(serverUrl, userName)
                            else permissionRequest.launch(
                                arrayOf(
                                    Manifest.permission.ACCESS_FINE_LOCATION,
                                    Manifest.permission.ACCESS_COARSE_LOCATION
                                )
                            )
                        },
                        onToggleRoute = { toggleRouteRecording(!recording) },
                        onTakePhoto = {
                            if (!sharing || latestLocation == null) photoStatus = "Comparte la ubicación y espera la señal GPS antes de enviar una foto."
                            else try {
                                val photoFile = File(cacheDir, "photos/${UUID.randomUUID()}.jpg")
                                photoFile.parentFile?.mkdirs()
                                val uri = FileProvider.getUriForFile(this, "com.example.hakaton.fileprovider", photoFile)
                                pendingPhotoUri = uri
                                cameraCapture.launch(uri)
                            } catch (error: Exception) { photoStatus = "No se pudo abrir la cámara: ${error.message}" }
                        },
                        onChoosePhoto = {
                            if (!sharing || latestLocation == null) photoStatus = "Comparte la ubicación y espera la señal GPS antes de enviar una foto."
                            else photoPicker.launch("image/*")
                        },
                        onStopSharing = ::stopSharing,
                        onOpenMap = { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(serverUrl.trim().trimEnd('/') + "/"))) },
                        modifier = Modifier.padding(insets)
                    )
                }
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun startSharing(serverUrl: String, userName: String) {
        val base = serverUrl.trim().trimEnd('/')
        if (!base.startsWith("http://") && !base.startsWith("https://")) {
            status = "La dirección debe comenzar con http:// o https://."
            return
        }
        if (sharing) return

        activeServer = base
        activeName = userName.trim().ifBlank { "Brigadista" }.take(48)
        sharingEpoch++
        recording = false
        sharing = true
        status = "Buscando señal GPS…"
        coordinates = "Esperando señal GPS"
        accuracyText = "Activa la ubicación del teléfono si no aparece una posición."

        val fine = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine && !coarse) {
            sharing = false
            status = "Falta el permiso de ubicación."
            return
        }

        val manager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) = onLocationFix(location)
        }
        locationListener = listener
        var requested = 0
        val allowedProviders = manager.getProviders(true).filter { provider ->
            provider == LocationManager.GPS_PROVIDER && fine ||
                provider == LocationManager.NETWORK_PROVIDER && (fine || coarse)
        }
        for (provider in allowedProviders) {
            try {
                manager.requestLocationUpdates(provider, 3_000L, 2f, listener, Looper.getMainLooper())
                requested++
                manager.getLastKnownLocation(provider)?.let(::onLocationFix)
            } catch (_: SecurityException) {
                // The user can revoke location while this screen is open.
            } catch (_: IllegalArgumentException) {
                // Some devices do not provide every Android location provider.
            }
        }
        if (requested == 0) {
            sharing = false
            locationListener = null
            status = "No hay proveedor GPS disponible. Activa la ubicación y vuelve a intentar."
        }
    }

    private fun onLocationFix(location: Location) {
        latestLocation = location
        coordinates = String.format(Locale.getDefault(), "%.5f, %.5f", location.latitude, location.longitude)
        accuracyText = "Precisión aproximada: ${location.accuracy.toInt()} m"
        status = if (recording) "Dibujando ruta · GPS activo" else "Ubicación compartida · GPS activo"
        uploadLocation(location)
    }

    private fun toggleRouteRecording(enabled: Boolean) {
        if (!sharing) return
        recording = enabled
        status = if (enabled) "Dibujando ruta · GPS activo" else "Traza detenida · ubicación compartida"
        latestLocation?.let(::uploadLocation)
    }

    private fun uploadLocation(location: Location) {
        if (!sharing) return
        val payload = JSONObject()
            .put("id", sessionId)
            .put("name", activeName)
            .put("lat", location.latitude)
            .put("lon", location.longitude)
            .put("accuracy", location.accuracy.toDouble().coerceAtLeast(0.0))
            .put("timestamp", location.time)
            .put("recording", recording)
        val endpoint = "$activeServer/api/mobile/location"
        val epoch = sharingEpoch
        lifecycleScope.launch {
            try {
                uploadMutex.withLock {
                    if (!sharing || epoch != sharingEpoch) return@withLock
                    withContext(Dispatchers.IO) { postJson(endpoint, payload) }
                }
                if (sharing && epoch == sharingEpoch) status = if (recording) "Dibujando ruta · GPS activo" else "Ubicación compartida · GPS activo"
            } catch (error: Exception) {
                if (sharing) status = "Sin conexión con Alerta Cercado: ${error.message ?: "revisa el servidor"}"
            }
        }
    }

    private fun uploadPhoto(uri: Uri) {
        val location = latestLocation
        if (!sharing || location == null) {
            photoStatus = "Comparte la ubicación y espera la señal GPS antes de enviar una foto."
            return
        }
        if (photoBusy) return
        val epoch = sharingEpoch
        val query = listOf(
            "sessionId" to sessionId,
            "name" to activeName,
            "lat" to location.latitude.toString(),
            "lon" to location.longitude.toString(),
            "accuracy" to location.accuracy.toString(),
            "timestamp" to location.time.toString()
        ).joinToString("&") { (key, value) ->
            "${URLEncoder.encode(key, "UTF-8")}=${URLEncoder.encode(value, "UTF-8")}"
        }
        val endpoint = "$activeServer/api/mobile/photo?$query"
        photoBusy = true
        photoStatus = "Preparando y enviando foto con la ubicación GPS…"
        lifecycleScope.launch {
            try {
                val bytes = withContext(Dispatchers.IO) { compressPhoto(uri) }
                if (epoch != sharingEpoch || !sharing) return@launch
                withContext(Dispatchers.IO) { postPhoto(endpoint, bytes) }
                photoStatus = "Foto enviada y marcada en el mapa · ${bytes.size / 1024} KB."
            } catch (error: Exception) {
                photoStatus = "No se pudo enviar la foto: ${error.message ?: "comprueba el servidor"}"
            } finally {
                photoBusy = false
            }
        }
    }

    private fun compressPhoto(uri: Uri): ByteArray {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        val boundsStream = contentResolver.openInputStream(uri)
            ?: throw IOException("No se pudo abrir la foto seleccionada.")
        boundsStream.use { BitmapFactory.decodeStream(it, null, options) }
        if (options.outWidth <= 0 || options.outHeight <= 0) throw IOException("El archivo de imagen no es válido.")
        var sample = 1
        while (options.outWidth / sample > 1600 || options.outHeight / sample > 1600) sample *= 2
        options.inJustDecodeBounds = false
        options.inSampleSize = sample
        val bitmap = contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
            ?: throw IOException("No se pudo decodificar la foto.")
        val rotation = try {
            contentResolver.openInputStream(uri)?.use { input ->
                when (ExifInterface(input).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                    ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                    ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                    ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                    else -> 0f
                }
            } ?: 0f
        } catch (_: Exception) { 0f }
        val oriented = if (rotation != 0f) {
            Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, Matrix().apply { postRotate(rotation) }, true)
                .also { if (it !== bitmap) bitmap.recycle() }
        } else bitmap
        return try {
            ByteArrayOutputStream().use { output ->
                if (!oriented.compress(Bitmap.CompressFormat.JPEG, 82, output)) throw IOException("No se pudo comprimir la foto.")
                output.toByteArray()
            }
        } finally { oriented.recycle() }
    }

    private fun postPhoto(endpoint: String, bytes: ByteArray) {
        val connection = URL(endpoint).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 15_000
            connection.readTimeout = 90_000
            connection.doOutput = true
            connection.setFixedLengthStreamingMode(bytes.size)
            connection.setRequestProperty("Content-Type", "image/jpeg")
            connection.setRequestProperty("Accept", "application/json")
            connection.outputStream.use { it.write(bytes) }
            val code = connection.responseCode
            val response = (if (code in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                val message = try { JSONObject(response).optString("error") } catch (_: Exception) { "HTTP $code" }
                throw IOException(message.ifBlank { "HTTP $code" })
            }
        } finally { connection.disconnect() }
    }

    private fun stopSharing() {
        if (!sharing) return
        val endpoint = "$activeServer/api/mobile/leave"
        val payload = JSONObject().put("id", sessionId)
        sharingEpoch++
        lifecycleScope.launch {
            try {
                uploadMutex.withLock { withContext(Dispatchers.IO) { postJson(endpoint, payload) } }
            } catch (_: Exception) {
                // The server removes a disconnected user automatically after 90 seconds.
            }
        }
        stopLocationUpdates()
        sharing = false
        recording = false
        status = "Ubicación desconectada"
        coordinates = "Sin ubicación compartida"
        accuracyText = "La ruta guardada dejará de mostrarse al desconectar."
    }

    private fun stopLocationUpdates() {
        val listener = locationListener ?: return
        val manager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        try {
            manager.removeUpdates(listener)
        } catch (_: SecurityException) {
            // Permission may already have been revoked.
        }
        locationListener = null
    }

    override fun onDestroy() {
        stopLocationUpdates()
        super.onDestroy()
    }

    private fun postJson(endpoint: String, payload: JSONObject) {
        val connection = URL(endpoint).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 5_000
            connection.readTimeout = 5_000
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.setRequestProperty("Accept", "application/json")
            connection.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            val code = connection.responseCode
            val response = (if (code in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                val message = try { JSONObject(response).optString("error") } catch (_: Exception) { "HTTP $code" }
                throw IOException(message.ifBlank { "HTTP $code" })
            }
        } finally {
            connection.disconnect()
        }
    }
}

@Composable
private fun TrackerScreen(
    serverUrl: String,
    onServerUrlChange: (String) -> Unit,
    userName: String,
    onUserNameChange: (String) -> Unit,
    sharing: Boolean,
    recording: Boolean,
    status: String,
    coordinates: String,
    accuracyText: String,
    photoStatus: String,
    photoBusy: Boolean,
    onShare: () -> Unit,
    onToggleRoute: () -> Unit,
    onTakePhoto: () -> Unit,
    onChoosePhoto: () -> Unit,
    onStopSharing: () -> Unit,
    onOpenMap: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(modifier = modifier.fillMaxSize(), color = Forest) {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 22.dp, vertical = 30.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text("ALERTA CERCADO", color = Lime, fontSize = 13.sp, fontWeight = FontWeight.Bold, letterSpacing = 2.sp)
                Text("Ubicación de brigada", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.SemiBold)
                Text("Comparte tu posición con el centro de monitoreo y registra el acceso al fuego.", color = Color(0xFF9EAEA4), lineHeight = 21.sp)
            }

            Card(colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(16.dp)) {
                Column(Modifier.fillMaxWidth().padding(17.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Box(Modifier.background(if (sharing) Mint else Color(0xFF66776D), CircleShape).padding(5.dp)) {}
                        Column {
                            Text(if (sharing) "COMPARTIENDO" else "SIN CONEXIÓN", color = if (sharing) Mint else Color(0xFFB2BDB4), fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                            Text(status, color = Color(0xFFE2EAE2), fontSize = 13.sp)
                        }
                    }
                    Text(coordinates, color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.SemiBold)
                    Text(accuracyText, color = Color(0xFF9EAEA4), fontSize = 12.sp)
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(11.dp)) {
                OutlinedTextField(
                    value = userName,
                    onValueChange = onUserNameChange,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Nombre visible en el mapa") },
                    singleLine = true,
                    enabled = !sharing
                )
                OutlinedTextField(
                    value = serverUrl,
                    onValueChange = onServerUrlChange,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Servidor Alerta Cercado") },
                    supportingText = { Text("Emulador: http://10.0.2.2:4174 · Teléfono: usa la IP local del computador") },
                    singleLine = true,
                    enabled = !sharing,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done)
                )
                if (!sharing) {
                    Button(
                        onClick = onShare,
                        modifier = Modifier.fillMaxWidth().height(52.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Lime, contentColor = Color(0xFF1D281A)),
                        shape = RoundedCornerShape(11.dp)
                    ) { Text("Compartir ubicación", fontWeight = FontWeight.Bold) }
                }
                OutlinedButton(onClick = onOpenMap, modifier = Modifier.fillMaxWidth().height(50.dp), shape = RoundedCornerShape(11.dp)) {
                    Text("Abrir mapas y planificación", color = Lime, fontWeight = FontWeight.Bold)
                }
            }

            Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF202D28)), shape = RoundedCornerShape(16.dp)) {
                Column(Modifier.fillMaxWidth().padding(17.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("TRAZA DE ACCESO", color = Mint, fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.3.sp)
                    Text(
                        if (recording) "El mapa está dibujando tu recorrido GPS."
                        else "Tu ubicación se muestra sin línea hasta que empieces a marcar la ruta.",
                        color = Color(0xFFD0DBD2), lineHeight = 20.sp
                    )
                    Button(
                        onClick = onToggleRoute,
                        enabled = sharing,
                        modifier = Modifier.fillMaxWidth().height(52.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (recording) Color(0xFFFF9B78) else Mint,
                            contentColor = Color(0xFF13221D),
                            disabledContainerColor = Color(0xFF35433D),
                            disabledContentColor = Color(0xFF91A098)
                        ),
                        shape = RoundedCornerShape(11.dp)
                    ) {
                        Text(if (recording) "Detener dibujo de ruta" else "Dibujar o marcar ruta", fontWeight = FontWeight.Bold)
                    }
                    if (sharing) {
                        OutlinedButton(onClick = onStopSharing, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(11.dp)) {
                            Text("Dejar de compartir ubicación", color = Color(0xFFE5B4A6))
                        }
                    }
                }
            }

            Card(colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(16.dp)) {
                Column(Modifier.fillMaxWidth().padding(17.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("ESTADO ACTUAL", color = Mint, fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.3.sp)
                    Text("Toma o elige una foto. Se enviará al mapa con la ubicación GPS actual.", color = Color(0xFFD0DBD2), lineHeight = 20.sp)
                    Button(
                        onClick = onTakePhoto,
                        enabled = sharing && !photoBusy,
                        modifier = Modifier.fillMaxWidth().height(50.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Lime, contentColor = Color(0xFF1D281A)),
                        shape = RoundedCornerShape(11.dp)
                    ) { Text(if (photoBusy) "Enviando foto…" else "Tomar foto", fontWeight = FontWeight.Bold) }
                    OutlinedButton(
                        onClick = onChoosePhoto,
                        enabled = sharing && !photoBusy,
                        modifier = Modifier.fillMaxWidth().height(50.dp),
                        shape = RoundedCornerShape(11.dp)
                    ) { Text("Elegir de la galería", color = Lime, fontWeight = FontWeight.Bold) }
                    Text(photoStatus, color = Color(0xFF9EAEA4), fontSize = 12.sp, lineHeight = 18.sp)
                }
            }

            Spacer(Modifier.height(2.dp))
            Text(
                "Mantén esta app compartiendo ubicación mientras te desplazas. La línea representa los puntos GPS recibidos; al detener la traza, el marcador permanece visible mientras sigas conectado.",
                color = Color(0xFF82948A), fontSize = 12.sp, lineHeight = 18.sp
            )
        }
    }
}
