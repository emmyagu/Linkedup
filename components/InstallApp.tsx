    "use client";

import { Download } from "lucide-react";
import { useEffect, useState } from "react";

type InstallPromptEvent = Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

function isInstallPromptEvent(event: Event): event is InstallPromptEvent {
    return "prompt" in event &&
        typeof event.prompt === "function" &&
        "userChoice" in event;
}

export default function InstallApp() {

    const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
    const [showButton, setShowButton] = useState(false);
    const [isIOS, setIsIOS] = useState(false);
    const [installError, setInstallError] = useState<string | null>(null);

    useEffect(() => {
        const isIOSDevice =
            /iphone|ipad|ipod/i.test(
                navigator.userAgent
            );

        const isStandalone =
            window.matchMedia(
                "(display-mode: standalone)"
            ).matches ||
            ("standalone" in navigator && navigator.standalone === true);

        if (isStandalone) {
            return;
        }

        setIsIOS(isIOSDevice);
        if (isIOSDevice) {
            setShowButton(true);
            return;
        }

        setShowButton(true);

        function handleBeforeInstallPrompt(event: Event) {
            if (!isInstallPromptEvent(event)) return;
            event.preventDefault();
            setInstallPrompt(event);
            setInstallError(null);
            setShowButton(true);
        }

        window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
        return () => window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    }, []);

    async function installApp() {
        if (isIOS) {
            window.alert(
                "Install CandySwap:\n\n" +
                "1. Tap Share button\n" +
                "2. Select Add to Home Screen\n" +
                "3. Tap Add"
            );
            return;
        }

        if (!installPrompt) {
            window.alert(
                "To install CandySwap, open your browser menu and choose Install CandySwap or Add to Home Screen."
            );
            return;
        }

        try {
            await installPrompt.prompt();
            const result = await installPrompt.userChoice;
            setInstallPrompt(null);
            if (result.outcome === "dismissed") {
                setInstallError("Installation was cancelled. You can install CandySwap from your browser menu.");
            } else {
                setShowButton(false);
            }
        } catch (error) {
            setInstallPrompt(null);
            setInstallError(error instanceof Error ? error.message : "Could not start app installation.");
        }
    }

    return (
        <>
            {showButton && (
                <button
                    type="button"
                    onClick={installApp}
                    aria-label="Install CandySwap"
                    className="inline-flex min-h-9 items-center gap-2 rounded-full border border-white bg-red-600 px-4 py-2 text-[10px] font-medium uppercase tracking-wide text-white shadow-sm transition-colors hover:border-white hover:bg-red-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 sm:text-xs"
                >
                    <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                    INSTALL CANDYSWAP
                </button>
            )}
            {installError && (
                <p className="mt-2 max-w-xs text-center text-xs text-red-300" role="alert">
                    {installError}
                </p>
            )}
        </>
    );

}
