import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/react';
import App from './App.jsx';
import './index.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

function ClerkBridgedApp() {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const { user: clerkUser } = useUser();
  const { signOut } = useClerk();
  return (
    <App
      hasClerk
      clerkAuth={{ isLoaded, isSignedIn, userId, clerkUser, getToken, signOut }}
    />
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {publishableKey ? (
      <ClerkProvider publishableKey={publishableKey}>
        <ClerkBridgedApp />
      </ClerkProvider>
    ) : (
      <App hasClerk={false} />
    )}
  </StrictMode>
);
