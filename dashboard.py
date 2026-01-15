
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import func
from app.database import SessionLocal
from app.models.resume import ResumeScore
from app.models.roadmap import Roadmap

router = APIRouter()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

@router.get("/summary")
def dashboard_summary(user_id: int = 1, db: Session = Depends(get_db)):
    total_resumes = db.query(ResumeScore).filter(ResumeScore.user_id == user_id).count()
    avg_score = db.query(func.avg(ResumeScore.overall_score)).filter(
        ResumeScore.user_id == user_id
    ).scalar()

    total_roadmaps = db.query(Roadmap).filter(Roadmap.user_id == user_id).count()

    return {
        "total_resumes": total_resumes,
        "average_score": round(avg_score or 0, 2),
        "total_roadmaps": total_roadmaps
    }

@router.get("/score-trend")
def score_trend(user_id: int = 1, db: Session = Depends(get_db)):
    records = db.query(
        ResumeScore.created_at,
        ResumeScore.overall_score
    ).filter(ResumeScore.user_id == user_id).all()

    return [
        {"date": r.created_at.strftime("%Y-%m-%d"), "score": r.overall_score}
        for r in records
    ]
