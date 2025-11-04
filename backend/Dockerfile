FROM node:20-bullseye


RUN apt-get update && apt-get install -y netcat


WORKDIR /app
COPY package.json ./
RUN npm install --production

COPY . .


RUN mkdir -p ./uploads

ENV PORT=4000
EXPOSE 4000
COPY wait-for-db.sh /app/
RUN chmod +x /app/wait-for-db.sh
CMD ["/app/wait-for-db.sh"]

