# Configurar Firebase Auth + Firestore en AuraPlayer

1. Crea un proyecto gratuito en https://console.firebase.google.com/ (plan **Spark**, nunca se pausa por inactividad).
2. En **Build → Authentication → Sign-in method**, activa **Correo electrónico/contraseña**.
3. En **Build → Firestore Database**, crea la base de datos en modo producción.
4. En la pestaña **Reglas (Rules)** de Firestore, pega y publica exactamente esto:

```firestore
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid}/sync/{docId} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

5. En **Project Settings → Your apps → Web (`</>`)**, registra una app web y copia el bloque `firebaseConfig`.
6. Copia `.env.example` a `.env.local` en la raíz del repo y completa las 6 variables `VITE_FIREBASE_*`.
7. Compila Windows/Android (`pnpm build`, `pnpm tauri build` / `tauri android build`).

## Seguridad
- Las claves web de Firebase identifican el proyecto y son públicas por diseño.
- El aislamiento de playlists, favoritos, historial y `youtubeApiKey` por usuario se garantiza exclusivamente con las **Firestore Security Rules** anteriores (`request.auth.uid == uid`).
- `.env.local` está ignorado en `.gitignore`.
