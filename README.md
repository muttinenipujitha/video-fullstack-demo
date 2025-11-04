# Fullstack Video Demo (Dockerized)

This package contains a full-stack demo with:
- Backend: Node.js + Express (video upload, processing, streaming, Socket.io)
- Database: MySQL (dockerized)
- Frontend: static HTML/CSS/JS served from the backend

## Requirements
- Docker & Docker Compose installed.

## Quick start (one command)
From the project root (where docker-compose.yml is located), run:

```
docker-compose up --build
```

This will:
- Start a MySQL container with database `video_demo`
- Build and run the backend (port 4000)
- Serve the frontend at `http://localhost:4000`

## Usage
1. Open http://localhost:4000
2. Register an account (enter email/password; org name optional)
3. Login
4. Upload a small MP4/WebM video
5. Watch the processing progress and play the video

## Notes
- FFmpeg is installed inside the backend container (used for frame extraction).
- Uploaded videos are stored on host at `backend/uploads/`.
- To stop and remove containers: `docker-compose down -v`


