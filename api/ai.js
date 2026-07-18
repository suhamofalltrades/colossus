export default async function handler(req, res) {
    const { q } = req.query;
    if (!q) return res.status(400).json({ error: 'Query parameter "q" is required' });

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
        return res.status(200).json({ answer: "Gemini API key is missing in environment setup. Please configure GEMINI_API_KEY." });
    }

    // System instructions to enforce tight token limits and minimal response length
    const systemInstruction = "Answer the user query in exactly 1 or 2 sentences. Be direct, straightforward, and concise. Do not use Markdown formatting or lists.";

    try {
        const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${geminiKey}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [
                        {
                            parts: [{ text: `${systemInstruction}\n\nQuery: ${q}` }]
                        }
                    ]
                })
            }
        );

        const data = await response.json();
        let text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "Unable to formulate quick summary.";
        return res.status(200).json({ answer: text.trim() });
    } catch (err) {
        console.error('Gemini call failed:', err.message);
        return res.status(200).json({ answer: "Could not generate quick answer at this moment." });
    }
}
