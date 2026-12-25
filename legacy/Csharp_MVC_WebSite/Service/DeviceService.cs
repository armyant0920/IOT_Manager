using Csharp_MVC_WebSite.Controllers;
using Csharp_MVC_WebSite.IOT.device;
using System;
using System.Collections.Generic;
using System.Data.Entity;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Web;

namespace Csharp_MVC_WebSite.Service
{
    public static class DeviceService
    {
        //private static readonly Lazy<IOTEntities1> instance = new Lazy<IOTEntities1>();
        //public static IOTEntities1 Instance => instance.Value;
        static IOTEntities1 Instance;
        private static bool isRunning = false;

        public static async Task StartCheck() {
            if (!isRunning) { 
                isRunning = true;
                await Task.Run(async() => {
                    while (isRunning)
                    {
                        await CheckDevices();
                        await Task.Delay(1000 * 30);

                    }
                   
                });
            }   
        
        }
        public async static Task CheckDevices() {
            Instance = new IOTEntities1();
            Console.WriteLine("check device");
            List<device> devices = Instance.device.ToList();
            foreach (device device in devices)
            {
                try {
                    bool alive = await CheckDeviceStatus(device);


                }
                catch (Exception ex){
                    Console.WriteLine(ex.ToString());
                }
               
                
                
            }
        
        }


        public static async Task<bool> CheckDeviceStatus(device device)
        {
            using (HttpClient client = new HttpClient())
            {

                //var content = new StringContent("",Encoding.UTF8,"text/plain");
                try {
                    int alive;
                    var response = await client.GetAsync(string.Format($"http://{device.wifiip}/test1"));
                    if (response.IsSuccessStatusCode)
                    {
                        alive = 1;
                    }
                    else { 
                        alive= 0;
                    }
                    device.status = alive;
                    
                    Instance.device.Attach(device);//使用Attach 僅更新部分欄位
                    Instance.Entry(device).State = EntityState.Modified;

                    await Instance.SaveChangesAsync();
                    return true;

                } catch (Exception ex)
                {

                    Console.WriteLine(ex.ToString());
                    return false;
                }
               

               

            }

        }
    }
}