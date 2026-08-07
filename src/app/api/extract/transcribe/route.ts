import { NextResponse } from "next/server";

export async function POST(request: Request) {
    try {
        // 1. Get the raw form data from the frontend
        const formData = await request.formData();
        const file = formData.get("file");
        const provider = formData.get("provider") || "groq";

        if (!file || typeof file === "string") {
            return NextResponse.json({ error: "No valid audio file provided" }, { status: 400 });
        }

        let response;

        if (provider === "sarvam") {
            const sarvamFormData = new FormData();
            sarvamFormData.append("file", file, "audio.webm");

            response = await fetch("https://api.sarvam.ai/speech-to-text", {
                method: "POST",
                headers: {
                    "api-subscription-key": process.env.SARVAM_API_KEY as string
                },
                body: sarvamFormData,
            });
        } else {
            // Default to Groq
            const groqFormData = new FormData();
            groqFormData.append("file", file, file.name || "audio.webm");
            groqFormData.append("model", "whisper-large-v3");
            groqFormData.append("temperature", "0.0");
            groqFormData.append("response_format", "json");

            response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${process.env.GROQ_API_KEY}`
                },
                body: groqFormData,
            });
        }

        // 4. Catch and log exact API errors if it fails
        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            console.error(`${provider} API Error Details:`, errorData);
            return NextResponse.json({ error: `${provider} API error` }, { status: 500 });
        }

        // 5. Return the transcribed text to the frontend
        const data = await response.json();
        
        // Normalize the response text
        const text = provider === "sarvam" ? data.transcript : data.text;
        
        return NextResponse.json({ text });

    } catch (error) {
        console.error("Transcription Route Error:", error);
        return NextResponse.json({ error: "Failed to process audio." }, { status: 500 });
    }
}