package com.example.hakaton.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable

private val FieldColors = darkColorScheme(
    primary = TealMint,
    secondary = CoralSignal,
    tertiary = TealDeep,
    background = androidx.compose.ui.graphics.Color(0xFF102E35),
    surface = androidx.compose.ui.graphics.Color(0xFF183F42)
)

@Composable
fun HakatonTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = FieldColors, content = content)
}
