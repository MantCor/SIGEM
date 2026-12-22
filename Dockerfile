# Etapa 1: Compilación
FROM node:26-alpine AS builder
WORKDIR /app

# Instalamos pnpm globalmente con npm
RUN npm install -g pnpm@latest

# Declaramos los argumentos que recibirá desde el docker-compose
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY

# Los convertimos en variables de entorno para que Vite los lea en build time
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY

# Copiamos únicamente el manifiesto de dependencias para aprovechar el caché de Docker
COPY package.json pnpm-lock.yaml ./

# Instalación estricta y limpia
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm run build

# Etapa 2: Servidor de producción (Nginx)
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html/SIGEM
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]