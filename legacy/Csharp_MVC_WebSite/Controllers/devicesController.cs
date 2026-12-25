using System;
using System.Collections.Generic;

using System.Data.Entity;
using System.Linq;
using System.Threading.Tasks;
using System.Net;
using System.Web;
using System.Web.Mvc;
using Csharp_MVC_WebSite.IOT.device;
using System.Net.Http;
using System.Data.Entity.Core.Metadata.Edm;
using System.Text;
using Microsoft.SqlServer.Server;
using Csharp_MVC_WebSite.Auth;

namespace Csharp_MVC_WebSite.Controllers
{
    public class devicesController : Controller
    {
        private IOTEntities1 db = new IOTEntities1();

        // GET: devices

        [MyAuth(AuthLevel = MyAuth.AuthoriztionLevel.Normal)]
        public async Task<ActionResult> Index()
        {
            return View(await db.device.ToListAsync());
        }

        // GET: devices/Details/5
        [MyAuth(AuthLevel = MyAuth.AuthoriztionLevel.Admin)]
        public async Task<ActionResult> Details(string macid)
        {
            if (macid==null)
            {
                return new HttpStatusCodeResult(HttpStatusCode.BadRequest);
            }
            device device = await db.device.FindAsync(macid);
            if (device == null)
            {
                return HttpNotFound();
            }
            return View(device);
        }

        // GET: devices/Create
        public ActionResult Create()
        {
            return View(new device());
        }

        // POST: devices/Create
        // 若要避免過量張貼攻擊，請啟用您要繫結的特定屬性。
        // 如需詳細資料，請參閱 https://go.microsoft.com/fwlink/?LinkId=317598。
        [HttpPost]
        //[ValidateAntiForgeryToken]
        public async Task<ActionResult> Create([Bind(Include = "deviceid,macid,wifiip,description,status,start_time,end_time,interval")] device device)
        {
            string req = Request.ToString();
            if (ModelState.IsValid)
            {
                try {
                    var existingDevice = await db.device.FindAsync(device.macid);
                    if (existingDevice == null)
                    {
                        db.device.Add(device);
                    }
                    else
                    {
                        //如果是已經存在的設備,只更新wifiIP
                        existingDevice.wifiip = device.wifiip;
                        //device.deviceid = existingDevice.deviceid;

                        //db.Entry(existingDevice).CurrentValues.SetValues(device);
                        db.Entry(existingDevice).CurrentValues.SetValues(existingDevice);
                    }

                    await db.SaveChangesAsync();
                }
                catch(Exception ex) { 
                    Console.WriteLine(ex.ToString());
                }
                
                return RedirectToAction("Index");
            }

            return View(device);
        }

        // GET: devices/Edit/5
        [MyAuth(AuthLevel = MyAuth.AuthoriztionLevel.Admin)]
        public async Task<ActionResult> Edit(string macid)
        {
            if (macid==null)
            {
                return new HttpStatusCodeResult(HttpStatusCode.BadRequest);
            }
            device device = await db.device.FindAsync(macid);
            if (device == null)
            {
                return HttpNotFound();
            }
            return View(device);
        }

        // POST: devices/Edit/5
        // 若要避免過量張貼攻擊，請啟用您要繫結的特定屬性。
        // 如需詳細資料，請參閱 https://go.microsoft.com/fwlink/?LinkId=317598。
        [HttpPost]
        [ValidateAntiForgeryToken]
        public async Task<ActionResult> Edit([Bind(Include = "deviceid,macid,wifiip,description,status,start_time,end_time,interval")] device device)
        {
            if (ModelState.IsValid)
            {
                try {
                    if (! await SetConfig(device)) {
                        throw new Exception("update device config fail");
                    }

                    db.Entry(device).State = EntityState.Modified;
                    await db.SaveChangesAsync();
                    return RedirectToAction("Index");

                } catch (Exception ex) { 

                    ModelState.AddModelError(string.Empty, ex.ToString());
                }

                
            }
            return View(device);
        }

       

        // GET: devices/Delete/5
        public async Task<ActionResult> Delete(string macid)
        {
            if (macid == null )
            {
                return new HttpStatusCodeResult(HttpStatusCode.BadRequest);
            }
            device device = await db.device.FindAsync(macid);
            if (device == null)
            {
                return HttpNotFound();
            }
            return View(device);
        }

        // POST: devices/Delete/5
        [HttpPost, ActionName("Delete")]
        //[ValidateAntiForgeryToken]
        public async Task<ActionResult> DeleteConfirmed(string macid)
        {
            device device = await db.device.FindAsync(macid);
            db.device.Remove(device);
            await db.SaveChangesAsync();
            return RedirectToAction("Index");
        }

        [HttpPost]
        [Route("ACK")]
        public async Task<ActionResult> ACK(string macid,string wifiip,string description,int interval) { 
            var existDevice = await db.device.FindAsync(macid);
            if (existDevice == null)
            {
                //執行加入動作
                device new_device = new device();
                new_device.status = 1;
                new_device.macid = macid;
                new_device.wifiip = wifiip;
                new_device.description = description;
                new_device.interval = interval;
                new_device.signin = DateTime.Now;
                db.device.Add(new_device);
                await db.SaveChangesAsync();
                return Content("register new device success");
            }
            else {
                //若已存在,但wifi有變更,更新wifi(否則server找不到設備)
                existDevice.wifiip = wifiip;
                existDevice.lastupdate = DateTime.Now;
                await db.SaveChangesAsync();
                    
                return Content(string.Format($"check device:{macid} wifi:{wifiip} is online"));
            
            }
          
            
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                db.Dispose();
            }
            base.Dispose(disposing);
        }

        public async Task<bool> SetConfig(device device) {
            using (HttpClient client = new HttpClient())
            {

                
                var formData = new List<KeyValuePair<string, string>>();

                formData.Add(new KeyValuePair<string, string>("interval",device.interval.ToString()));
                formData.Add(new KeyValuePair<string, string>("description", device.description));

                //var content = new StringContent("", Encoding.UTF8, "text/plain");
                var content = new FormUrlEncodedContent(formData);

                var response = await client.PostAsync(@"http://"+device.wifiip + "/SetConfig",content);

                if (response.IsSuccessStatusCode)
                {
                    return true;
                }
                else { return false; }

            }
        }
        public async Task<bool> CheckDeviceStatus(device device) {
            using (HttpClient client = new HttpClient()) {

                //var content = new StringContent("",Encoding.UTF8,"text/plain");
                var response = await client.GetAsync(device.wifiip+"/test1");
         
                if (response.IsSuccessStatusCode) { 
                    return true;
                }
                else {  return false; }

            }   

        }
    }
}