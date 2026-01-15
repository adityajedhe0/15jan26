
from sqlalchemy import Column, Integer, ForeignKey, DateTime
from sqlalchemy.dialects.sqlite import JSON
from datetime import datetime
from app.database import Base

class ResumeScore(Base):
    __tablename__ = "resume_scores"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    overall_score = Column(Integer)
    general_feedback = Column(JSON)
    strengths = Column(JSON)
    improvements = Column(JSON)
    detailed_feedback = Column(JSON)
    created_at = Column(DateTime, default=datetime.utcnow)
