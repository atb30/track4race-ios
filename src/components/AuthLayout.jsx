import React from "react";

// Pantallas de acceso (tema Track4Race): logo original arriba y tarjeta blanca.
export default function AuthLayout({ title, subtitle, footer, children }) {
  return (
    <div className="t4r-auth min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <img src="/track4race.png" alt="Track4Race" className="mx-auto h-32 w-auto max-w-full object-contain" />
          <h1 className={title === "Track&Race" ? "sr-only" : "mt-3 text-2xl font-bold tracking-tight text-foreground"}>{title}</h1>
          {subtitle && <p className="text-muted-foreground mt-3">{subtitle}</p>}
        </div>
        <div className="bg-card rounded-[20px] shadow-sm border border-border p-8">
          {children}
        </div>
        {footer && (
          <p className="text-center text-sm text-muted-foreground mt-6">{footer}</p>
        )}
      </div>
    </div>
  );
}
