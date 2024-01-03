import express from "express";
import redis from "redis";
import http from "http";
import fetch from "node-fetch";
import mysql from "mysql2/promise";
import dotenv from "dotenv";
import cors from "cors";
import { Server } from "socket.io";
import bodyParser from "body-parser";

const app = express();
app.use(bodyParser.json());
const server = http.createServer(app);
dotenv.config();

app.use(
  cors({
    origin: "*",
    methods: "*",
    allowedHeaders: "*",
  })
);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: "*",
  },
});

let redisClient;

(async () => {
  redisClient = redis.createClient({
    url: `redis://${process.env.REDIS_HOST}:${process.env.REDIS_PORT}`,
  });

  redisClient.on("error", (error) => console.error(`Error : ${error}`));

  await redisClient.connect();
  console.log("Connected to Redis.");
  console.log(`Connected to Redis//${process.env.REDIS_HOST}:${process.env.REDIS_PORT}`);
})();

server.listen(3000, () => {
  console.log(`Server is listening at ${server.address().port}`);
});

app.get("/", (req, res) => {
  res.send("Hello World!");
});

async function dbConnect() {
  return await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
  });
}

async function excuteDriverDataQuery(driverId) {
  const mysqlClient = await dbConnect();
  console.log("Connected to MySQL.");

  const query = `SELECT drivers.id, drivers.name, drivers.phone, drivers.email, COUNT(driver_orders.order_id) AS orders_count
  FROM drivers LEFT JOIN driver_orders ON drivers.id = driver_orders.driver_id WHERE drivers.id = ? GROUP BY drivers.id`;

  const [results] = await mysqlClient.execute(query, [driverId]);
  mysqlClient.end();
  console.log("Disconnected from MySQL after query.");

  return results;
}

async function verifyToken(token) {
  try {
    const response = await fetch(`${process.env.APP_DOMAIN}/api/getAuth`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    return await response.json();
        console.log(response.json);

  } catch (error) {
    console.error("Error:", error);
  }
}

async function getDriverData(driverId) {
  try {
    const results = await excuteDriverDataQuery(driverId);

    if (results.length > 0) {
      return results[0];
    } else {
      return null;
    }
  } catch (error) {
    console.error("Error:", error);
  }
}

function maxPointsCount(minutes, bySeconds) {
  return (minutes * 60) / bySeconds;
}

async function getActiveIds() {
  const pattern = "driver-*";
  const matchingKeys = await redisClient.keys(pattern);

  return matchingKeys.map((key) => key.replace("driver-", ""));
}

function getAssignedIds(results) {
  return results.map((result) => result.id);
}

// async function getActiveDriversDataWithCurrentLocationNew(activeIds,role) {
//   try {
//     if (role == "admin") {
//       const promises = activeIds.map(async (id) => {
//         const [driver, lastPoint] = await Promise.all([
//           redisClient.get(`driver-${id}`).then(JSON.parse),
//           redisClient
//             .lRange(`points-driver-${id}`, -1, -1)
//             .then(([lastPoint]) => (lastPoint ? JSON.parse(lastPoint) : null)),
//         ]);

//         driver.current_location = lastPoint;
//         console.log('admin data  ',driver);

//         return driver;
//       });

//     } else if (role == "company") {
//       // Check if the driver has orders associated with the user
//       const hasOrders = await Order.find({
//         user_id: user.id,
//         order_status: { $nin: ["cancelled", "deliveried"] },
//         driver_id: id
//       }).exec();
//       // If the driver has orders associated with the user, include in the result
//       if (hasOrders.length > 0) {
//         driver.current_location = lastPoint;
//         drivers.push(driver);
//         console.log('company',driver);
//         return driver;


//       }
//     }

//     console.log('out',driver);

//     return await Promise.all(promises);
//   } catch (error) {
//     console.error("Error:", error);
//   }
// }
async function getActiveDriversDataWithCurrentLocation(activeIds) {
  try {
    if (globalRole == "admin") {
      console.log('getActiveDriversDataWithCurrentLocation admin ', globalRole);
      const promises = activeIds.map(async (id) => {
        const [driver, lastPoint] = await Promise.all([
          redisClient.get(`driver-${id}`).then(JSON.parse),
          redisClient
            .lRange(`points-driver-${id}`, -1, -1)
            .then(([lastPoint]) => (lastPoint ? JSON.parse(lastPoint) : null)),
        ]);

        driver.current_location = lastPoint;
        console.log('admin ', driver);

        return driver;
      });


      return await Promise.all(promises);

    } else if (globalRole == "company") {
      console.log('getActiveDriversDataWithCurrentLocation company new ', activeIds);


      const promises = activeIds.map(async (id) => {
        const [driver, lastPoint] = await Promise.all([
          redisClient.get(`driver-${id}`).then(JSON.parse),
          redisClient
            .lRange(`points-driver-${id}`, -1, -1)
            .then(([lastPoint]) => (lastPoint ? JSON.parse(lastPoint) : null)),
        ]);

        driver.current_location = lastPoint;

        // Check if the driver has orders associated with the user
        const [orders] = await connection.query(`
            SELECT orders.*, drivers.*
            FROM orders
            LEFT JOIN drivers ON orders.driver_id = drivers.id
            WHERE orders.user_id = ? 
              AND orders.order_status NOT IN ('cancelled', 'deliveried')
              AND drivers.driver_id = ?
          `, [company.id, id]);
        console.log('getActiveDriversDataWithCurrentLocation orders', orders, 'company.id', company.id);
        // If the driver has orders associated with the user, include in the result
        if (orders.length > 0) {
          console.log('company', driver);
          return driver;
        }

        // If no orders are associated, return null (not included in the result)
        // return null;
      });

      // Filter out null values (drivers without orders)
      const companyDrivers = (await Promise.all(promises)).filter(driver => driver !== null);

      return companyDrivers;
      // const promises = activeIds.map(async (id) => {
      //   const [driver, lastPoint] = await Promise.all([
      //     redisClient.get(`driver-${id}`).then(JSON.parse),
      //     redisClient
      //       .lRange(`points-driver-${id}`, -1, -1)
      //       .then(([lastPoint]) => (lastPoint ? JSON.parse(lastPoint) : null)),
      //   ]);

      //   driver.current_location = lastPoint;
      //   console.log('admin ', driver);

      //   return driver;
      // });
    }

    // return await Promise.all(promises);
  } catch (error) {
    console.error("Error:", error);
  }
}

async function getAssignedDrivers(activeIds) {
  try {
    const mysqlClient = await dbConnect();
    console.log("Connected to MySQL.");

    const query =
      `select id, name, phone, email, (select count(*) from orders
    inner join driver_orders on orders.id = driver_orders.order_id where drivers.id = driver_orders.driver_id) as orders_count
    from drivers where` +
      `${(await activeIds).length > 0
        ? ` drivers.id not in (${(await activeIds).join()}) and`
        : ``
      }` +
      ` exists (select * from orders
      inner join driver_orders on orders.id = driver_orders.order_id where drivers.id = driver_orders.driver_id and date(driver_orders.created_at) = ?
      and (order_status = ?
        or (order_status = ? and not exists (select * from order_statuses where orders.id = order_statuses.order_id and order_statuses.type = ?))))`;

    const dateOfToday = new Date().toISOString().split("T")[0];
    const [results] = await mysqlClient.execute(query, [
      dateOfToday,
      "pending",
      "arrived",
      "delivery",
    ]);
    mysqlClient.end();
    console.log("Disconnected from MySQL after query.");
    if (results.length > 0) {
      return results;
    } else {
      return [];
    }
  } catch (error) {
    console.error("Error:", error);
  }
}

async function getIdleDrivers(activeIds, assignedIds) {
  try {
    const mysqlClient = await dbConnect();
    console.log("Connected to MySQL.");

    const excludedIds = [...activeIds, ...assignedIds];

    const query =
      `select id, name, phone, email, (select count(*) from orders
      inner join driver_orders on orders.id = driver_orders.order_id
      where drivers.id = driver_orders.driver_id) as orders_count from drivers` +
      `${excludedIds.length > 0
        ? ` where drivers.id not in (${excludedIds.join()});`
        : `;`
      }`;

    const dateOfToday = new Date().toISOString().split("T")[0];
    const [results] = await mysqlClient.execute(query, [
      dateOfToday,
      dateOfToday,
    ]);
    mysqlClient.end();
    console.log("Disconnected from MySQL after query.");

    if (results.length > 0) {
      return results;
    } else {
      return [];
    }
  } catch (error) {
    console.error("Error:", error);
  }
}




// async function getDriversStatesNew(role) {
//   try {
//     const activeIds = await getActiveIds();
//     const [activeDrivers, assignedDrivers] = await Promise.all([
//       getActiveDriversDataWithCurrentLocationNew(activeIds,role),
//       getAssignedDrivers(activeIds),
//     ]);
//     const idleDrivers = await getIdleDrivers(
//       activeIds,
//       getAssignedIds(assignedDrivers)
//     );

//     return {
//       active_data: activeDrivers,
//       assigned_data: assignedDrivers,
//       idle_data: idleDrivers,
//       active_count: activeDrivers.length,
//       assigned_count: assignedDrivers.length,
//       idle_count: idleDrivers.length,
//       message: "Drivers listed successfully",
//     };
//   } catch (error) {
//     console.error("Error:", error);
//   }
// }

async function getDriversStates() {
  try {
    const activeIds = await getActiveIds();
    const [activeDrivers, assignedDrivers] = await Promise.all([
      getActiveDriversDataWithCurrentLocation(activeIds),
      getAssignedDrivers(activeIds),
    ]);
    const idleDrivers = await getIdleDrivers(
      activeIds,
      getAssignedIds(assignedDrivers)
    );
    console.log('getDriversStates', activeDrivers);

    return {
      active_data: activeDrivers,
      assigned_data: assignedDrivers,
      idle_data: idleDrivers,
      active_count:  activeDrivers ? activeDrivers.length : null,
      assigned_count: assignedDrivers.length,
      idle_count: idleDrivers.length,
      message: "Drivers listed successfully",
    };
  } catch (error) {
    console.error("Error:", error);
  }
}

async function getUnassignedOrders() {
  try {
    const mysqlClient = await dbConnect();
    console.log("Connected to MySQL.");

    const query = `select 
      orders.*, 
      deliveries.*, 
      pickups.*, 
      address_company_delivery.id AS address_company_delivery_id, address_company_delivery.name AS address_company_delivery_name, address_company_delivery.address AS address_company_delivery, 
      address_doctor_delivery.id AS address_doctor_delivery_id, address_doctor_delivery.name AS address_doctor_delivery_name, address_doctor_delivery.address AS address_doctor_delivery, 
      address_company_pickup.id AS address_company_pickup_id, address_company_pickup.name AS address_company_pickup_name, address_company_pickup.address AS address_company_pickup, 
      address_doctor_pickup.id AS address_doctor_pickup_id, address_doctor_pickup.name AS address_doctor_pickup_name, address_doctor_pickup.address AS address_doctor_pickup
      FROM orders LEFT JOIN deliveries ON deliveries.order_id = orders.id
        LEFT JOIN pickups ON pickups.order_id = orders.id
        LEFT JOIN address_companies AS address_company_delivery ON address_company_delivery.id = deliveries.address_company_id
        LEFT JOIN address_doctors AS address_doctor_delivery ON address_doctor_delivery.id = deliveries.address_doctor_id
        LEFT JOIN address_companies AS address_company_pickup ON address_company_pickup.id = pickups.address_company_id
        LEFT JOIN address_doctors AS address_doctor_pickup ON address_doctor_pickup.id = pickups.address_doctor_id
      WHERE order_status = ?
      AND NOT EXISTS ( SELECT 1 FROM driver_orders WHERE driver_orders.order_id = orders.id )
      ORDER BY orders.id DESC`;

    let [results] = await mysqlClient.execute(query, ["pending"]);
    mysqlClient.end();
    console.log("Disconnected from MySQL after query.");

    if (results.length > 0) {
      results = results.map((order) => {
        return {
          order_id: order.id,
          user_id: order.user_id,
          order_code: order.order_code,
          status_type: order.order_status,
          service: order.service_type,
          order_type: order.order_type,
          pickup_address_name: order[`address_${order.pickup}_pickup_name`],
          pickup_address: order[`address_${order.pickup}_pickup`],
          delivery_address_name:
            order[`address_${order.delivery}_delivery_name`],
          delivery_address: order[`address_${order.delivery}_delivery`],
        };
      });

      return results;
    } else {
      return [];
    }
  } catch (error) {
    console.error("Error:", error);
  }
}

async function getOrderDetialsData(orderId) {
  try {
    const mysqlClient = await dbConnect();
    console.log("Connected to MySQL.", orderId);
    const query = `SELECT 
    orders.*,
    orders.id AS id_order,
    deliveries.*,
    pickups.*, 
    order_statuses.*, 
    address_company_delivery.id AS address_company_delivery_id, 
    address_company_delivery.name AS address_company_delivery_name, 
    address_company_delivery.address AS address_company_delivery, 
    address_doctor_delivery.id AS address_doctor_delivery_id, 
    address_doctor_delivery.name AS address_doctor_delivery_name, 
    address_doctor_delivery.address AS address_doctor_delivery, 
    address_company_pickup.id AS address_company_pickup_id, 
    address_company_pickup.name AS address_company_pickup_name, 
    address_company_pickup.address AS address_company_pickup, 
    address_doctor_pickup.id AS address_doctor_pickup_id, 
    address_doctor_pickup.name AS address_doctor_pickup_name, 
    address_doctor_pickup.address AS address_doctor_pickup
      FROM orders 
      LEFT JOIN deliveries ON deliveries.order_id = orders.id
      LEFT JOIN pickups ON pickups.order_id = orders.id
      LEFT JOIN (
    SELECT order_id, MAX(created_at) AS latest_created_at
    FROM order_statuses
    GROUP BY order_id
      ) AS order_statuses_max ON order_statuses_max.order_id = orders.id
      LEFT JOIN order_statuses AS order_statuses ON order_statuses.order_id = orders.id AND order_statuses.created_at = order_statuses_max.latest_created_at
      LEFT JOIN address_companies AS address_company_delivery ON address_company_delivery.id = deliveries.address_company_id
      LEFT JOIN address_doctors AS address_doctor_delivery ON address_doctor_delivery.id = deliveries.address_doctor_id
      LEFT JOIN address_companies AS address_company_pickup ON address_company_pickup.id = pickups.address_company_id
      LEFT JOIN address_doctors AS address_doctor_pickup ON address_doctor_pickup.id = pickups.address_doctor_id
      WHERE orders.id = ? AND orders.order_status IN ('pending', 'pickedup', 'deliveried')
      ORDER BY orders.id DESC`;

    let results = await mysqlClient.execute(query, [orderId]);
    mysqlClient.end();
    console.log("Disconnected from MySQL after query.");
    if (results.length > 0) {
      return {
        order_id: results[0][0].id_order,
        user_id: results[0][0].user_id,
        order_code: results[0][0].order_code,
        status_type: results[0][0].order_status,
        service: results[0][0].service_type,
        order_type: results[0][0].order_type,
        pickup_address_name: results[0][0][`address_${results[0][0].pickup}_pickup_name`],
        pickup_address: results[0][0][`address_${results[0][0].pickup}_pickup`],
        delivery_address_name:
          results[0][0][`address_${results[0][0].delivery}_delivery_name`],
        delivery_address: results[0][0][`address_${results[0][0].delivery}_delivery`],
        order_status_last: results[0][0].status,
        driver_id: results[0][0].driver_id ?? null,
      };

    } else {
      return [];
    }
  } catch (error) {
    console.error("Error:", error);
  }
}

async function locationUpdatedHandler(data, driverId, role) {
  if (role !== "driver") {
    console.log("Admin Unauthorized to emit driver-location-updated.");
    socket.disconnect();
    return;
  }

  console.log("Driver: ", driverId, data, Date.now());

  let driverData = null;
  const driverCachedData = await redisClient.get(`driver-${driverId}`);
  console.log("1- driverCachedData", driverCachedData);
  if (!driverCachedData) {
    console.log("2- !null == true");
    const driver = await getDriverData(driverId);
    if (!driver) {
      // throw new Error("Driver not found.");
    console.log("Driver not found", driverId);
      
    }
    driverData = driver ?driver:null;
    console.log("3- driverData", driverData);
    await redisClient.setEx(
      `driver-${driverId}`,
      15 * 60, // 15 minutes
      JSON.stringify(driver)
    );
  } else {
    console.log("4- else", driverCachedData);
    await redisClient.setEx(
      `driver-${driverId}`,
      15 * 60, // 15 minutes
      typeof driverCachedData === "string"
        ? driverCachedData
        : JSON.stringify(driverCachedData)
    );
  }

  driverData = driverData || JSON.parse(driverCachedData);

  if (
    (await redisClient.lRange(`points-driver-${driverId}`, 0, -1)).length >=
    maxPointsCount(15, 10)
  ) {
    await redisClient.rPop(`points-driver-${driverId}`);
  }

  await redisClient.rPush(
    `points-driver-${driverId}`,
    JSON.stringify({
      lat: data.lat,
      lng: data.lng,
      timestamp: Date.now(),
    })
  );
  await redisClient.expire(`points-driver-${driverId}`, 15 * 60); // 15 minutes

  const response = { ...driverData };
  response.points = (
    await redisClient.lRange(`points-driver-${driverId}`, 0, -1)
  ).map((item) => {
    return JSON.parse(item);
  });
  response.latest_point = JSON.parse(
    (await redisClient.lRange(`points-driver-${driverId}`, -1, -1))[0]
  );

  io.to("admin-channel").emit("drivers-updated", await getDriversStates());

  io.to("admin-channel").emit(
    `admin-driver-location-updated-${driverId}`,
    response
  );
}

let globalRole; // Declare the global variable
let company; // Declare the global variable

io.on("connection", async (socket) => {
  console.log(`Socket ${socket.id} connected.`);






  try {




    const authToken = socket.handshake.headers.authorization;

    const { user, role } = await verifyToken(authToken);
      console.log("globalRole." ,globalRole);
      console.log("company." ,company);
    globalRole = user.role; // Assign the value to the global variable
      console.log("globalRole." ,globalRole);
      console.log("company." ,company);

    company = user; // Assign the value to the global variable

    if (!authToken || !user || ["admin", "company", "driver","user-company","user-admin"].indexOf(role) === -1) {
      console.log("Unauthorized.");
      socket.disconnect();
      return;
    }
    // io.emit("drivers-updated-new", await getDriversStatesNew(role));
    console.log("role  general ." , role);

    if (role == "admin" || role == "company") {
      console.log(`admin ${user.id} joined admin-channel.`);
      socket.join("admin-channel");
    }

    if (role == "company") {
      console.log(`company ${user.id} joined company-channel.`);
    }
    socket.on("driver-location-updated", async (data) =>
      locationUpdatedHandler(data, user.id, role)
    );

    socket.on("orders-updated", async () => {
      console.log("orders-updated emitted.");
      io.to("admin-channel").emit(
        "orders-updated",
        await getUnassignedOrders()
      );
    });

    socket.on("change-submited", async () => {
      console.log('final  change-submited to send to app =', 1);
      io.emit("driver-changes", 1);
    });

    socket.on("drivers-updated", async () => {
      console.log("drivers-updated emitted.");
      io.to("admin-channel").emit("drivers-updated", await getDriversStates());
    });
    // socket.on("sendOrderData", async (orderId) => {
    //   const result = await getOrderDetialsData(orderId);
    //   console.log("send result data of sendOrderData  ", result);
      
    //   // io.emit('sendOrderData', result);
    //   io.emit("sendOrderData", result);
    // });


    // console.log('driver-event Change', req.body.data.value);

    // console.log('new IN driver', req.body.data);
    // const result = true;
    // io.emit('driver-changes', result);
    // console.log(`result From Driver Change `, result);



  } catch (error) {
    console.error("Error:", error);
  }

  socket.on("disconnect", () => {
    console.log(`Socket ${socket.id} disconnected.`);
  });
});

app.post("/emit-event", async (req, res) => {
  if (req.body?.secret !== process.env.SOCKET_EMITTER_SECRET)
    return res.sendStatus(401);

  const supportedEvents = ["orders-updated", "drivers-updated"];

  if (req.body.event && supportedEvents.includes(req.body.event)) {
    let data = null;
    if (req.body.event === "orders-updated") data = await getUnassignedOrders();
    if (req.body.event === "drivers-updated") data = await getDriversStates();

    io.to("admin-channel").emit(req.body.event, data);
  }

  return res
    .json({ message: "Orders updated emitted successfully." })
    .status(200);
});
app.post("/driver-event", async (req, res) => {

  if (req.body?.secret !== process.env.SOCKET_EMITTER_SECRET)
    return res.sendStatus(401);

  const supportedEvents = ["change-submited"];

  if (req.body.event && supportedEvents.includes(req.body.event)) {
    let data = null;
    if (req.body.event === "change-submited") data = 1;

    // console.log('driver-event Change', req.body.data.value); // Debugging statement to check the value of req.body.data.value
    console.log('Socket event emitted:', req.body.event, data); // Debugging statement to check if the socket event is emitted
    // io.to("admin-channel").emit("change-submited", data);
    io.emit("driver-changes", data);
  } else {
    console.log('Unsupported event:', req.body.event); // Debugging statement to check if the event is supported
  }

  return res
    .status(200)
    .json({ message: 1 });
});

app.post("/order-event", async (req, res) => {
console.log('in');
  if (req.body?.secret !== process.env.SOCKET_EMITTER_SECRET)
    return res.sendStatus(401);

  const supportedEvents = ["sendOrderData"];

  if (req.body.event && supportedEvents.includes(req.body.event)) {
    let data = null;
    if (req.body.event === "sendOrderData") data = 1;
    console.log('new IN', req.body.data.value);
    const orderId = req.body.data.value;
    const result = await getOrderDetialsData(orderId);
    io.to('admin-channel').emit('sendOrderData', result);
    console.log(`result of sendOrderData `, result);
  } else {
    console.log('Unsupported event:', req.body.event); // Debugging statement to check if the event is supported
  }

  return res
    .status(200)
    .json({ sendOrderData: "data has been changed" });
});
