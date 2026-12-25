FROM node:22-alpine
# Fonts for the preview watermark (sharp draws its text with system fonts; Alpine ships none).
RUN apk add --no-cache fontconfig font-dejavu
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY . .
EXPOSE 8080
CMD ["node", "server.js"]
