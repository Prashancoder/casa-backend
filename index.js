const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { MongoClient, ObjectId } = require("mongodb");

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5001;

/*
  ============================
  MONGODB CONFIGURATION
  ============================
*/

const mongoUri = process.env.MONGO_URI;
let db;
let leadsCollection;

// Initialize MongoDB connection
const connectDB = async () => {
  try {
    const client = new MongoClient(mongoUri);
    await client.connect();
    db = client.db();
    leadsCollection = db.collection("leads");
    console.log("Connected to MongoDB successfully");
  } catch (error) {
    console.error("MongoDB connection error:", error);
    console.log("Starting with in-memory storage for development...");
    
    // Fallback to in-memory storage
    const leads = [];
    leadsCollection = {
      insertOne: async (doc) => {
        const newDoc = { ...doc, _id: new Date().getTime().toString() };
        leads.push(newDoc);
        return { insertedId: newDoc._id };
      },
      find: () => ({
        sort: () => ({
          toArray: async () => leads
        })
      }),
      countDocuments: async (filter = {}) => {
        if (filter.createdAt && filter.createdAt.$gte) {
          const today = new Date(filter.createdAt.$gte);
          return leads.filter(lead => new Date(lead.createdAt) >= today).length;
        }
        return leads.length;
      },
      aggregate: () => ({
        toArray: async () => {
          const sourceCounts = {};
          leads.forEach(lead => {
            sourceCounts[lead.source] = (sourceCounts[lead.source] || 0) + 1;
          });
          return Object.entries(sourceCounts).map(([source, count]) => ({ _id: source, count }));
        }
      })
    };
  }
};

/*
  ============================
  CORS CONFIGURATION
  ============================
*/

const allowedOrigins = [
  "https://turnkey.casaexotique.in",
  "http://localhost:5000",
  "http://localhost:3000",
  "http://localhost:5002",
  "http://localhost:5173",
  process.env.FRONTEND_URL,
].filter(Boolean);

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true);

      if (allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        console.log("Blocked by CORS:", origin);
        callback(null, false);
      }
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json());

/*
  ============================
  UTILITY FUNCTIONS
  ============================
*/

// Extract source from subdomain or request
const getSourceFromRequest = (req) => {
  const host = req.get('host') || '';
  const referer = req.get('referer') || '';
  
  // Try to extract from subdomain
  if (host.includes('casaexotique.in')) {
    return host;
  }
  
  // Try to extract from referer
  if (referer.includes('casaexotique.in')) {
    try {
      const url = new URL(referer);
      return url.host;
    } catch (e) {
      // If URL parsing fails, return default
    }
  }
  
  // Default source
  return 'casaexotique.in';
};

/*
  ============================
  LEAD API
  ============================
*/

app.post("/api/lead", async (req, res) => {
  console.log("Incoming Lead:", req.body);

  try {
    const {
      name,
      email,
      phone,
      visitDate,
      project = "Casa Exotique",
    } = req.body || {};

    if (!name || !phone) {
      return res.status(400).json({
        success: false,
        error: "Name and phone are required",
      });
    }

    const leadData = {
      name: name.trim(),
      email: email?.trim() || "",
      phone: phone.trim(),
      visitDate: visitDate?.trim() || "",
      project,
      source: getSourceFromRequest(req),
      createdAt: new Date(),
    };

    // Insert lead into MongoDB
    const result = await leadsCollection.insertOne(leadData);

    console.log("Lead saved successfully:", result.insertedId);

    return res.status(200).json({
      success: true,
      leadId: result.insertedId,
      message: "Lead submitted successfully",
    });
  } catch (error) {
    console.error("Server Error:", error);
    return res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  }
});

/*
  ============================
  ADMIN PANEL API
  ============================
*/

// Get all leads
app.get("/api/admin/leads", async (req, res) => {
  try {
    const leads = await leadsCollection
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({
      success: true,
      leads,
    });
  } catch (error) {
    console.error("Error fetching leads:", error);
    return res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  }
});

// Get lead statistics
app.get("/api/admin/stats", async (req, res) => {
  try {
    const totalLeads = await leadsCollection.countDocuments();
    const todayLeads = await leadsCollection.countDocuments({
      createdAt: {
        $gte: new Date(new Date().setHours(0, 0, 0, 0))
      }
    });

    const sourceStats = await leadsCollection.aggregate([
      {
        $group: {
          _id: "$source",
          count: { $sum: 1 }
        }
      }
    ]).toArray();

    return res.status(200).json({
      success: true,
      stats: {
        totalLeads,
        todayLeads,
        sourceStats
      }
    });
  } catch (error) {
    console.error("Error fetching stats:", error);
    return res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  }
});

/*
  ============================
  HEALTH CHECK
  ============================
*/

app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

/*
  ============================
  START SERVER
  ============================
*/

const startServer = async () => {
  await connectDB();
  
  app.listen(PORT, () => {
    console.log(`Backend running on port ${PORT}`);
    console.log(`Health check available at: http://localhost:${PORT}/health`);
  });
};

startServer().catch(console.error);

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('Shutting down gracefully...');
  if (db) {
    await db.client.close();
  }
  process.exit(0);
});
