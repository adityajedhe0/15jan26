
from fastapi import FastAPI
from app.database import Base, engine
from app.routes import auth, resume, roadmap, dashboard

Base.metadata.create_all(bind=engine)

app = FastAPI(title="NextStep Advisor API")

app.include_router(auth.router, prefix="/api/auth", tags=["Auth"])
app.include_router(resume.router, prefix="/api/resume", tags=["Resume"])
app.include_router(roadmap.router, prefix="/api/roadmap", tags=["Roadmap"])

app.include_router(dashboard.router, prefix="/api/dashboard", tags=["Dashboard"])
