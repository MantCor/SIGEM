import { useEffect, useRef, useState } from "react";

export function LedTicker({ text, maxLength = 22, className = "" }) {
    const containerRef = useRef(null);
    const textRef = useRef(null);
    const [shouldScroll, setShouldScroll] = useState(false);

    useEffect(() => {
        // Si sobrepasa el ancho real del contenedor o la cantidad umbral
        if (containerRef.current && textRef.current) {
            const isOverflowing = textRef.current.scrollWidth > containerRef.current.clientWidth;
            setShouldScroll(isOverflowing);
        } else if (typeof text === "string" && text.length > maxLength) {
            setShouldScroll(true);
        }
    }, [text, maxLength]);

    if (!shouldScroll) {
        return (
            <span ref={containerRef} className={`truncate block ${className}`}>
                {text}
            </span>
        );
    }

    return (
        <div ref={containerRef} className={`marquee-container ${className}`}>
            <span
                ref={textRef}
                className="marquee-content marquee-active inline-block"
            >
                {/* Se añade un separador si quieres ciclo continuo o ida y vuelta */}
                {text} &nbsp;&nbsp;&nbsp; {text}
            </span>
        </div>
    );
}